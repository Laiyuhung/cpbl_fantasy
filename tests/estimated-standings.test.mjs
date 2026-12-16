import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateStandings, countedWeeksByManager } from '../src/lib/shared/estimatedStandings.js'

// 測試用的最小數據模型：打擊 HR、R（越多越好），投手 ERA（越低越好，用 ER／出局數重算）
const FIELDS = ['hr', 'r', 'er', 'outs']
const fns = {
  makeEmptyAggregate: () => Object.fromEntries(FIELDS.map((f) => [f, 0])),
  addRowToAggregate: (t, r) => { FIELDS.forEach((f) => { t[f] += Number(r[f] || 0) }); return t },
  normalizeStatRow: (r) => r,
  isLowerBetter: (c) => c === 'ERA',
  resolveCategoryValue: (s, c) => (c === 'HR' ? s.hr : c === 'R' ? s.r : s.outs > 0 ? (s.er * 27) / s.outs : 0),
}
const BAT = ['HR', 'R']
const PIT = ['ERA']
const row = (manager_id, week_number, stats) => ({ manager_id, week_number, ...stats })
// 例行賽對戰：比分＝類別制的項目勝場；done＝週已結束
const mu = (week, a, b, sa, sb, { done = false, tie = 0 } = {}) => ({
  week_number: week, week_type: 'regular_season', manager_id_a: a, manager_id_b: b, score_a: sa, score_b: sb, tie_categories_count: tie,
  winner_manager_id: done && sa !== sb ? (sa > sb ? a : b) : null, is_tie: done && sa === sb,
})
const run = (opts) => estimateStandings({ batterCategories: BAT, pitcherCategories: PIT, fns, ...opts })
const by = (res) => Object.fromEntries(res.rows.map((r) => [r.managerId, r]))
const total = (e) => e.w + e.l + e.t

// 單週：A 三項全最好、D 全最差
const W1 = [
  row('A', 1, { hr: 5, r: 9, er: 1, outs: 27 }),
  row('B', 1, { hr: 3, r: 6, er: 3, outs: 27 }),
  row('C', 1, { hr: 2, r: 4, er: 4, outs: 27 }),
  row('D', 1, { hr: 0, r: 1, er: 9, outs: 27 }),
]
// 第 2 週：順序完全反過來（D 最好、A 最差）
const W2 = [
  row('A', 2, { hr: 0, r: 1, er: 9, outs: 27 }),
  row('B', 2, { hr: 2, r: 4, er: 4, outs: 27 }),
  row('C', 2, { hr: 3, r: 6, er: 3, outs: 27 }),
  row('D', 2, { hr: 5, r: 9, er: 1, outs: 27 }),
]
const M1 = [mu(1, 'A', 'B', 3, 0, { done: true }), mu(1, 'C', 'D', 3, 0, { done: true })]
const M2live = [mu(2, 'A', 'C', 0, 3), mu(2, 'B', 'D', 0, 3)] // 第 2 週進行中，已有比分

test('countedWeeksByManager：照即時戰績規則（有比分／已裁定／平手才算，排除輪空與非例行賽）', () => {
  const m = countedWeeksByManager([
    ...M1,
    mu(2, 'A', 'C', 0, 0), // 進行中、還是 0-0 → 即時戰績還沒算
    mu(2, 'B', 'D', 1, 0),
    mu(3, 'A', 'D', 0, 0, { done: true }), // 週結束 0-0 → 判平手，算
    { week_number: 3, week_type: 'regular_season', manager_id_a: 'B', manager_id_b: null, score_a: 2, score_b: 0, winner_manager_id: 'B', is_tie: false }, // 輪空
    { ...mu(4, 'A', 'B', 2, 1, { done: true }), week_type: 'playoffs' },
  ])
  assert.deepEqual([...m.get('A')].sort(), [1, 3])
  assert.deepEqual([...m.get('B')].sort(), [1, 2])
  assert.deepEqual([...m.get('C')].sort(), [1])
  assert.deepEqual([...m.get('D')].sort(), [1, 2, 3])
  // 比分是字串（numeric 欄位）也要能判斷
  assert.deepEqual([...countedWeeksByManager([{ week_number: 5, manager_id_a: 'X', manager_id_b: 'Y', score_a: '0', score_b: '0.5' }]).get('X')], [5])
})

test('單週：一場對戰平均，W+L+T＝項目數', () => {
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: W1, countedWeeks: countedWeeksByManager(M1) })
  assert.equal(res.ready, true)
  const r = by(res)
  assert.deepEqual([r.A.est.w, r.A.est.l, r.A.est.t], [3, 0, 0])
  assert.deepEqual([r.D.est.w, r.D.est.l, r.D.est.t], [0, 3, 0])
  assert.deepEqual([r.B.est.w, r.B.est.l, r.B.est.t], [2, 1, 0]) // 6 勝 3 敗 ÷ 3 位對手
  assert.equal(r.A.est.rank, 1); assert.equal(r.D.est.rank, 4)
  for (const x of res.rows) assert.equal(total(x.est), 3)
  assert.deepEqual(res.weeks, [1])
})

test('逐週累加：第 2 週用第 2 週自己的數據，不是把某一週乘 2', () => {
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: [...W1, ...W2], countedWeeks: countedWeeksByManager([...M1, ...M2live]) })
  const r = by(res)
  // A：第 1 週 3-0-0 + 第 2 週 0-3-0 = 3-3-0（若錯用第 2 週 ×2 會是 0-6-0，用第 1 週 ×2 會是 6-0-0）
  assert.deepEqual([r.A.est.w, r.A.est.l, r.A.est.t], [3, 3, 0])
  assert.deepEqual([r.D.est.w, r.D.est.l, r.D.est.t], [3, 3, 0])
  assert.deepEqual([r.B.est.w, r.B.est.l, r.B.est.t], [3, 3, 0]) // 2-1 + 1-2
  for (const x of res.rows) { assert.equal(total(x.est), 6); assert.equal(x.est.games, 6); assert.equal(x.est.pct, 0.5); assert.equal(x.est.rank, 1) }
  assert.deepEqual(res.weeks, [1, 2])
})

test('第 2 週全員 0（週已結束、判平手）：保留第 1 週的勝敗，再加上第 2 週的全部平手，總數和即時一致', () => {
  const M2zero = [mu(2, 'A', 'C', 0, 0, { done: true, tie: 3 }), mu(2, 'B', 'D', 0, 0, { done: true, tie: 3 })]
  const zeros = ['A', 'B', 'C', 'D'].map((id) => row(id, 2, { hr: 0, r: 0, er: 0, outs: 0 }))
  // 即時戰績（v_live_league_standings 的算法）：第 1 週 3-0-0／0-3-0，第 2 週 0-0-3
  const live = [
    { manager_id: 'A', wins: 3, losses: 0, ties: 3, win_pct: 0.75, rank: 1 },
    { manager_id: 'B', wins: 0, losses: 3, ties: 3, win_pct: 0.25, rank: 3 },
    { manager_id: 'C', wins: 3, losses: 0, ties: 3, win_pct: 0.75, rank: 1 },
    { manager_id: 'D', wins: 0, losses: 3, ties: 3, win_pct: 0.25, rank: 3 },
  ]
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: [...W1, ...zeros], countedWeeks: countedWeeksByManager([...M1, ...M2zero]), liveStandings: live })
  const r = by(res)
  assert.deepEqual([r.A.est.w, r.A.est.l, r.A.est.t], [3, 0, 3])
  assert.deepEqual([r.B.est.w, r.B.est.l, r.B.est.t], [2, 1, 3])
  assert.deepEqual([r.D.est.w, r.D.est.l, r.D.est.t], [0, 3, 3])
  for (const x of res.rows) { assert.equal(total(x.est), 6); assert.equal(total(x.est), x.live.games) }
  assert.equal(r.A.est.pct, 0.75)
  assert.equal(r.A.diff, 0)
})

test('第 2 週完全沒有任何數據列（weeklyStats 只有第 1 週）也照樣估計，不沿用第 1 週', () => {
  const M2zero = [mu(2, 'A', 'C', 0, 0, { done: true }), mu(2, 'B', 'D', 0, 0, { done: true })]
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: W1, countedWeeks: countedWeeksByManager([...M1, ...M2zero]) })
  const r = by(res)
  assert.deepEqual([r.A.est.w, r.A.est.l, r.A.est.t], [3, 0, 3])
  for (const x of res.rows) assert.equal(total(x.est), 6)
})

test('全部週次都沒有數據列：只要對戰已計入，就以全部平手估計，不會變成「沒有數據」', () => {
  const M = [mu(1, 'A', 'B', 0, 0, { done: true }), mu(1, 'C', 'D', 0, 0, { done: true })]
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: [], countedWeeks: countedWeeksByManager(M) })
  assert.equal(res.ready, true)
  for (const x of res.rows) { assert.deepEqual([x.est.w, x.est.l, x.est.t], [0, 0, 3]); assert.equal(x.est.rank, 1) }
})

test('缺列：某位玩家該週沒有數據列，以 0 參與比較（不跳過、不中斷）', () => {
  const rows = W1.filter((x) => x.manager_id !== 'D') // D 第 1 週沒有資料列 → 全 0：HR、R 最少；ERA 0（沒投）→ 越低越好算最好
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: rows, countedWeeks: countedWeeksByManager(M1) })
  const r = by(res)
  assert.equal(total(r.D.est), 3)
  // D 對 A、B、C：HR、R 各輸 3 場，ERA 各贏 3 場 → 原始 3-6-0 ÷3 = 1-2-0
  assert.deepEqual([r.D.est.w, r.D.est.l, r.D.est.t], [1, 2, 0])
})

test('進行中但還是 0-0 的對戰、尚未開打的週次：不增加估計總數（和即時戰績一樣）', () => {
  const M = [...M1, mu(2, 'A', 'C', 0, 0), mu(2, 'B', 'D', 2, 1), mu(3, 'A', 'B', 0, 0), mu(3, 'C', 'D', 0, 0)]
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: [...W1, ...W2], countedWeeks: countedWeeksByManager(M) })
  const r = by(res)
  assert.equal(r.A.est.games, 3); assert.equal(total(r.A.est), 3)
  assert.equal(r.C.est.games, 3)
  assert.equal(r.B.est.games, 6); assert.equal(total(r.B.est), 6)
  assert.equal(r.D.est.games, 6)
  // B 第 2 週（2-1-0 ÷ 對手）；D 第 2 週最好（3-0-0）
  assert.deepEqual([r.D.est.w, r.D.est.l, r.D.est.t], [3, 3, 0])
})

test('輪空：沒有對手的週次不增加估計總數', () => {
  const ids = ['A', 'B', 'C']
  const M = [
    mu(1, 'A', 'B', 3, 0, { done: true }),
    { week_number: 1, week_type: 'regular_season', manager_id_a: 'C', manager_id_b: null, score_a: 3, score_b: 0, winner_manager_id: 'C', is_tie: false },
  ]
  const res = run({ managerIds: ids, weeklyStats: W1.filter((x) => ids.includes(x.manager_id)), countedWeeks: countedWeeksByManager(M) })
  const r = by(res)
  assert.equal(r.C.est.games, 0)
  assert.deepEqual([r.C.est.w, r.C.est.l, r.C.est.t], [0, 0, 0])
  assert.equal(total(r.A.est), 3)
})

test('單勝制：每週以 1 為單位，跨多週累加', () => {
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: [...W1, ...W2], countedWeeks: countedWeeksByManager([...M1, ...M2live]), recordUnit: 'matchup' })
  const r = by(res)
  for (const x of res.rows) { assert.equal(total(x.est), 2); assert.equal(x.est.games, 2) }
  // A：第 1 週 3 勝 ÷3 = 1-0-0，第 2 週 0-1-0 → 1-1-0
  assert.deepEqual([r.A.est.w, r.A.est.l, r.A.est.t], [1, 1, 0])
  // 全部 0 的週：單勝制整場平手，記 1 和
  const M2zero = [mu(2, 'A', 'C', 0, 0, { done: true }), mu(2, 'B', 'D', 0, 0, { done: true })]
  const z = by(run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: W1, countedWeeks: countedWeeksByManager([...M1, ...M2zero]), recordUnit: 'matchup' }))
  assert.deepEqual([z.A.est.w, z.A.est.l, z.A.est.t], [1, 0, 1])
  assert.deepEqual([z.D.est.w, z.D.est.l, z.D.est.t], [0, 1, 1])
})

test('跨多週：W+L+T＝計入週數 × 項目數，勝率與名次用累計結果', () => {
  // 三週：A 兩週最好、一週最差；D 相反
  const W3 = W1.map((x) => ({ ...x, week_number: 3 }))
  const M3 = [mu(3, 'A', 'D', 3, 0, { done: true }), mu(3, 'B', 'C', 2, 1, { done: true })]
  const M2done = [mu(2, 'A', 'C', 0, 3, { done: true }), mu(2, 'B', 'D', 0, 3, { done: true })]
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: [...W1, ...W2, ...W3], countedWeeks: countedWeeksByManager([...M1, ...M2done, ...M3]) })
  const r = by(res)
  for (const x of res.rows) assert.equal(total(x.est), 9)
  assert.deepEqual([r.A.est.w, r.A.est.l, r.A.est.t], [6, 3, 0])
  assert.deepEqual([r.D.est.w, r.D.est.l, r.D.est.t], [3, 6, 0])
  assert.ok(Math.abs(r.A.est.pct - 6 / 9) < 1e-9)
  assert.equal(r.A.est.rank, 1)
  assert.equal(r.D.est.rank, 4)
  assert.deepEqual(res.rows.map((x) => x.managerId), ['A', 'B', 'C', 'D'])
})

test('四捨五入後總數仍等於計入的項目數（最大餘數法）', () => {
  // 5 位玩家 → 對手 4 位，平均值常有小數
  const ids = ['A', 'B', 'C', 'D', 'E']
  const stats = [
    row('A', 1, { hr: 1, r: 2, er: 2, outs: 27 }), row('B', 1, { hr: 1, r: 3, er: 1, outs: 27 }), row('C', 1, { hr: 2, r: 2, er: 2, outs: 27 }),
    row('D', 1, { hr: 0, r: 5, er: 3, outs: 27 }), row('E', 1, { hr: 2, r: 0, er: 0, outs: 27 }),
  ]
  const M = [mu(1, 'A', 'B', 1, 1), mu(1, 'C', 'D', 2, 1)] // E 這週沒對戰（不計入）
  const res = run({ managerIds: ids, weeklyStats: stats, countedWeeks: countedWeeksByManager(M) })
  for (const x of res.rows) assert.equal(total(x.est), x.managerId === 'E' ? 0 : 3)
})

test('沒有計分項目、沒有已計入的週次 → ready=false 並附原因', () => {
  assert.equal(estimateStandings({ managerIds: ['A', 'B'], weeklyStats: W1, countedWeeks: new Map(), batterCategories: [], pitcherCategories: [], fns }).ready, false)
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: W1, countedWeeks: countedWeeksByManager([mu(1, 'A', 'B', 0, 0), mu(1, 'C', 'D', 0, 0)]) })
  assert.equal(res.ready, false)
  assert.match(res.reason, /還沒有計入戰績/)
})

test('每週各自四捨五入後再加總，不是把各週原始次數合併後才取整（審查回報的回歸案例）', () => {
  // 一個「越高越好」的項目，兩週數值都是 A=2、B=1、C=1、D=0；B 每週對三人：1 勝 1 敗 1 和 → 該週取整 1-0-0
  const stats = [1, 2].flatMap((wk) => [row('A', wk, { hr: 2 }), row('B', wk, { hr: 1 }), row('C', wk, { hr: 1 }), row('D', wk, { hr: 0 })])
  const M = [mu(1, 'A', 'B', 1, 0, { done: true }), mu(1, 'C', 'D', 1, 0, { done: true }), mu(2, 'A', 'C', 1, 0, { done: true }), mu(2, 'B', 'D', 1, 0, { done: true })]
  const one = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: stats.filter((x) => x.week_number === 1), countedWeeks: countedWeeksByManager(M.slice(0, 2)), batterCategories: ['HR'], pitcherCategories: [] })
  const two = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: stats, countedWeeks: countedWeeksByManager(M), batterCategories: ['HR'], pitcherCategories: [] })
  const b1 = by(one).B.est, b2 = by(two).B.est
  assert.deepEqual([b1.w, b1.l, b1.t], [1, 0, 0])
  assert.deepEqual([b2.w, b2.l, b2.t], [2, 0, 0], '兩週＝第 1 週估計＋第 2 週估計')
  for (const x of two.rows) assert.equal(total(x.est), 2)
  // 勝率與名次用顯示的累計估計戰績
  assert.equal(b2.pct, 1)
  assert.equal(by(two).B.est.rank, by(two).A.est.rank)
})

test('估計與即時的 W+L+T 不同時標記 gamesMatch=false（例如即時把輪空算進去），相同時為 true，沒有即時資料為 null', () => {
  const ids = ['A', 'B', 'C']
  const M = [
    mu(1, 'A', 'B', 3, 0, { done: true }),
    { week_number: 1, week_type: 'regular_season', manager_id_a: 'C', manager_id_b: null, score_a: 3, score_b: 0, winner_manager_id: 'C', is_tie: false },
  ]
  const live = [
    { manager_id: 'A', wins: 3, losses: 0, ties: 0, win_pct: 1, rank: 1 },
    { manager_id: 'B', wins: 0, losses: 3, ties: 0, win_pct: 0, rank: 3 },
    { manager_id: 'C', wins: 3, losses: 0, ties: 0, win_pct: 1, rank: 1 }, // 即時 view 把輪空算給 C
  ]
  const res = run({ managerIds: ids, weeklyStats: W1.filter((x) => ids.includes(x.manager_id)), countedWeeks: countedWeeksByManager(M), liveStandings: live })
  const r = by(res)
  assert.equal(r.A.gamesMatch, true)
  assert.equal(r.B.gamesMatch, true)
  assert.equal(r.C.gamesMatch, false)
  assert.equal(res.gamesMismatch, true)
  const noLive = run({ managerIds: ids, weeklyStats: W1.filter((x) => ids.includes(x.manager_id)), countedWeeks: countedWeeksByManager(M) })
  assert.equal(by(noLive).A.gamesMatch, null)
  assert.equal(noLive.gamesMismatch, false)
})

test('賽季中改過計分項目：即時舊週用舊項目數，估計用目前項目數 → 標記不一致，不硬湊總數', () => {
  // 第 1 週當時只有 2 個項目（即時記 2 場），現在聯盟有 3 個項目
  const live = [
    { manager_id: 'A', wins: 2, losses: 0, ties: 0, win_pct: 1, rank: 1 },
    { manager_id: 'B', wins: 0, losses: 2, ties: 0, win_pct: 0, rank: 3 },
    { manager_id: 'C', wins: 2, losses: 0, ties: 0, win_pct: 1, rank: 1 },
    { manager_id: 'D', wins: 0, losses: 2, ties: 0, win_pct: 0, rank: 3 },
  ]
  const res = run({ managerIds: ['A', 'B', 'C', 'D'], weeklyStats: W1, countedWeeks: countedWeeksByManager(M1), liveStandings: live })
  for (const x of res.rows) { assert.equal(total(x.est), 3); assert.equal(x.gamesMatch, false) }
  assert.equal(res.gamesMismatch, true)
})
