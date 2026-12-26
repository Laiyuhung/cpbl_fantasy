// 同分／平手說明：explainStandingsTies 的說明必須和 strictRanks／舊規則算出來的順序一致；文字格式；季後賽平手判定。
import test from 'node:test'
import assert from 'node:assert/strict'
import { strictRanks, explainStandingsTies, sidesOf, resolveTie, explainPair } from '../src/lib/shared/standingsTiebreak.js'
import { standingsTieText, playoffTieReason, playoffTieText, isSettledTiedMatchup, standingsTieDetail, tieNoteItems } from '../src/lib/shared/tieNoteText.js'

const M = (a, b, scoreA, scoreB, week = 1) => ({ a, b, scoreA, scoreB, winner: scoreA === scoreB ? null : (scoreA > scoreB ? a : b), isTie: scoreA === scoreB, tieCats: 0, week })

test('同分 → 先看同分組之間的對戰：說明和排名一致，並寫出雙方的對戰勝率', () => {
  // 週 1：A-B 6:4、C-D 5:5；週 2：A-C 4:6、B-D 6:4 → A、B 都是 10-10（同勝率），A 贏過 B
  const mem = ['A', 'B', 'C', 'D']
  const mu = [M('A', 'B', 6, 4, 1), M('C', 'D', 5, 5, 1), M('A', 'C', 4, 6, 2), M('B', 'D', 6, 4, 2)]
  const lots = { A: 0.1, B: 0.2, C: 0.3, D: 0.4 }
  const ranks = strictRanks({ members: mem, matchups: mu, isCategory: true, lots })
  const rows = mem.map((m) => ({ manager_id: m, wins: 0, win_pct: 0, rank: ranks[m] })).sort((x, y) => x.rank - y.rank)
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots, mode: 'official' })
  assert.ok(Object.keys(notes).length >= 1, '有同勝率的組就要有說明')
  const withH2h = Object.entries(notes).find(([, n]) => n.step === 'h2h')
  assert.ok(withH2h, '至少有一組是靠對戰分出來的')
  const n = withH2h[1]
  assert.ok(n.a > n.b, '排前面的對戰勝率較高')
  assert.match(standingsTieText(n, '對手隊'), /^同勝率，領先 對手隊：例行賽對戰勝率 \d+(\.\d+)?% vs \d+(\.\d+)?%$/)
})

test('對戰成績相同 → 上一週淨分；再相同 → 抽籤（籤號大的在前）', () => {
  const log = []
  // 三隊互打一輪、每場都平手 → 對戰成績全是 0.5、上一週淨分全是 0 → 抽籤
  const mu = [M('X', 'Y', 5, 5, 1), M('Y', 'Z', 5, 5, 2), M('X', 'Z', 5, 5, 3)]
  const order = resolveTie(['X', 'Y', 'Z'], sidesOf(mu, true), { X: 0.3, Y: 0.9, Z: 0.5 }, log)
  assert.deepEqual(order, ['Y', 'Z', 'X'])
  assert.equal(explainPair(log, 'Y', 'Z').step, 'lot')
  assert.match(standingsTieText({ step: 'lot', group: 3 }, 'Z隊'), /抽籤決定/)
  // X、Y 彼此各 5:5（對戰成績相同），但各自最後一週對別人的淨分不同
  const mu2 = [M('X', 'Y', 5, 5, 1), M('X', 'W', 7, 3, 2), M('Y', 'V', 4, 6, 2)]
  const log2 = []
  const ord2 = resolveTie(['X', 'Y'], sidesOf(mu2, true), { X: 0, Y: 1 }, log2)
  assert.deepEqual(ord2, ['X', 'Y'], '上一週淨分 X +4 > Y −2，雖然 Y 的籤號比較大')
  const e = explainPair(log2, 'X', 'Y')
  assert.equal(e.step, 'lastNet'); assert.equal(e.a, 4); assert.equal(e.b, -2)
  assert.match(standingsTieText(e, 'Y隊'), /上一週淨分 \+4 vs −2/)
})

test('三隊同分：每一對相鄰的隊伍各有說明，值是「同分組」的對戰勝率', () => {
  // A 贏 B、C；B 贏 C → 組內對戰勝率 A 100%、B 50%、C 0%
  const mu = [M('A', 'B', 6, 4, 1), M('A', 'C', 6, 4, 2), M('B', 'C', 6, 4, 3), M('A', 'D', 4, 6, 4), M('B', 'D', 6, 4, 4), M('C', 'D', 6, 4, 4)]
  const mem = ['A', 'B', 'C', 'D']
  const lots = { A: 0, B: 0, C: 0, D: 0 }
  const ranks = strictRanks({ members: mem, matchups: mu, isCategory: true, lots })
  const rows = mem.map((m) => ({ manager_id: m, rank: ranks[m] })).sort((x, y) => x.rank - y.rank)
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots, mode: 'official' })
  const upper = rows.filter((r) => notes[r.manager_id]).map((r) => r.manager_id)
  assert.ok(upper.length >= 1)
  for (const id of upper) assert.equal(notes[id].next, rows[rows.findIndex((r) => r.manager_id === id) + 1].manager_id, '說明對的是「下一列」')
})

test('畫面順序和規則對不上時不亂說原因；舊規則（勝場 → 總得分）能解釋才用', () => {
  // P、Q 勝率同（各 10-10）、勝場同、總得分同；策略規則的上一週淨分是 Q（0）> P（−4），所以 Q 應該在前
  const mu = [M('P', 'R', 7, 3, 1), M('Q', 'S', 5, 5, 1), M('P', 'S', 3, 7, 2), M('Q', 'R', 5, 5, 2)]
  const lots = { P: 0, Q: 1, R: 0, S: 0 }
  // 畫面 Q 在前（和策略規則一致）→ 有說明，是上一週淨分
  const ok = explainStandingsTies({ rows: [{ manager_id: 'Q', rank: 1 }, { manager_id: 'P', rank: 2 }, { manager_id: 'R', rank: 3 }, { manager_id: 'S', rank: 4 }], matchups: mu, isCategory: true, lots, mode: 'official' })
  assert.equal(ok.Q.step, 'lastNet')
  assert.equal(ok.Q.a, 0); assert.equal(ok.Q.b, -4)
  // 畫面 P 在前（和策略規則不符；勝場、總得分都相同、名次卻不同 → 舊規則也解釋不了）→ 不說
  const bad = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 2 }, { manager_id: 'R', rank: 3 }, { manager_id: 'S', rank: 4 }], matchups: mu, isCategory: true, lots, mode: 'official' })
  assert.equal(bad.P, undefined)
})

test('即時戰績：同勝率 → 勝場多的在前 → 總得分高的在前 → 完全相同並列', () => {
  const mu = [M('A', 'B', 3, 1, 1), M('C', 'D', 2, 2, 1)] // 進行中的對戰（比分非 0）
  const rows = [
    { manager_id: 'A', wins: 3, losses: 1, ties: 0, win_pct: 0.75, rank: 1 },
    { manager_id: 'C', wins: 2, losses: 2, ties: 0, win_pct: 0.5, rank: 2 },
    { manager_id: 'D', wins: 2, losses: 2, ties: 0, win_pct: 0.5, rank: 2 },
    { manager_id: 'B', wins: 1, losses: 3, ties: 0, win_pct: 0.25, rank: 4 },
  ]
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots: {}, mode: 'live' })
  assert.equal(notes.C.step, 'tied', 'C、D 勝場與總得分都相同 → 並列')
  assert.equal(standingsTieText(notes.C, 'D隊'), '與 D隊 完全同分（名次並列）')
  assert.equal(notes.A, undefined)
  const n2 = explainStandingsTies({ rows: [{ manager_id: 'A', wins: 4, losses: 4, ties: 0, win_pct: 0.5 }, { manager_id: 'B', wins: 3, losses: 3, ties: 0, win_pct: 0.5 }], matchups: [M('A', 'B', 4, 3, 1)], isCategory: true, mode: 'live' })
  assert.equal(n2.A.step, 'wins')
  assert.equal(standingsTieText(n2.A, 'B隊'), '同勝率，領先 B隊：勝場 4 vs 3')
})

test('季後賽平手：Higher seed wins → 種子高的勝；Head-to-head → 例行賽對戰勝場多的勝，相同再比種子', () => {
  const seed = playoffTieReason({ rule: 'Higher seed wins', aSd: 4, bSd: 1, h2hA: 3, h2hB: 0 })
  assert.equal(seed.winner_sd, 1); assert.equal(seed.kind, 'seed'); assert.equal(seed.h2h_a, 0, '這個規則不看對戰')
  assert.equal(playoffTieText(seed), '雙方比分相同，依聯盟設定由種子較高者勝出：#1 勝 #4')
  const h2h = playoffTieReason({ rule: 'Head-to-head', aSd: 4, bSd: 1, h2hA: 2, h2hB: 1 })
  assert.equal(h2h.winner_sd, 4); assert.equal(h2h.kind, 'h2h')
  assert.equal(playoffTieText(h2h), '雙方比分相同，依聯盟設定比例行賽對戰勝場：#4 2 勝 vs #1 1 勝，#4 勝出')
  const both = playoffTieReason({ rule: 'Head-to-head', aSd: 3, bSd: 2, h2hA: 1, h2hB: 1 })
  assert.equal(both.winner_sd, 2); assert.equal(both.kind, 'h2h-seed')
  assert.equal(playoffTieText(both), '雙方比分相同，例行賽對戰勝場也相同（各 1 勝），改由種子較高者勝出：#2 勝 #3')
  assert.equal(playoffTieReason({ rule: 'Head-to-head', aSd: 5, bSd: 6 }).winner_sd, 5)
  assert.equal(playoffTieText(null), '')
})

// ───────── 審查退回後的回歸測試 ─────────

test('即時戰績（非類別制）：沒結算的對戰依目前比分推算勝方，勝場要算進去（和 mv_live_league_standings 一致）', () => {
  // X 對 W 目前 4:2（尚無 winner）→ 即時 X 勝；Y 對 V 3:3 → 即時平手（不算勝）。只看 winner_manager_id 的話兩人勝場都是 0，會誤判成「總得分」。
  const mu = [{ a: 'X', b: 'W', scoreA: 4, scoreB: 2, winner: null, isTie: false, week: 1 }, { a: 'Y', b: 'V', scoreA: 3, scoreB: 3, winner: null, isTie: false, week: 1 }]
  const rows = [{ manager_id: 'X', win_pct: 0.5, rank: 1 }, { manager_id: 'Y', win_pct: 0.5, rank: 2 }]
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: false, mode: 'live' })
  assert.equal(notes.X.step, 'wins')
  assert.deepEqual([notes.X.a, notes.X.b], [1, 0])
  const cat = explainStandingsTies({ rows, matchups: mu, isCategory: true, mode: 'live' })
  assert.equal(cat.X.step, 'wins'); assert.deepEqual([cat.X.a, cat.X.b], [4, 3])
})

test('正式戰績 strict：資料庫名次並列（同一個 rank）時，不能說某隊因抽籤／對戰而領先', () => {
  const mu = [M('X', 'Y', 5, 5, 1), M('Y', 'Z', 5, 5, 2), M('X', 'Z', 5, 5, 3)]
  const lots = { X: 0.3, Y: 0.9, Z: 0.5 } // 依規則 Y、Z、X；畫面順序一致但名次並列
  const rows = [{ manager_id: 'Y', rank: 1 }, { manager_id: 'Z', rank: 1 }, { manager_id: 'X', rank: 3 }]
  assert.deepEqual(explainStandingsTies({ rows, matchups: mu, isCategory: true, lots, mode: 'official', rule: 'strict' }), {})
  const ok = explainStandingsTies({ rows: [{ manager_id: 'Y', rank: 1 }, { manager_id: 'Z', rank: 2 }, { manager_id: 'X', rank: 3 }], matchups: mu, isCategory: true, lots, mode: 'official', rule: 'strict' })
  assert.equal(ok.Y.step, 'lot'); assert.equal(ok.Z.step, 'lot')
})

test('抽籤那一關：籤號不外洩（a、b 為 null），文字只說「抽籤決定」', () => {
  const mu = [M('X', 'Y', 5, 5, 1)]
  const notes = explainStandingsTies({ rows: [{ manager_id: 'Y', rank: 1 }, { manager_id: 'X', rank: 2 }], matchups: mu, isCategory: true, lots: { X: 0.123456, Y: 0.654321 }, mode: 'official', rule: 'strict' })
  assert.equal(notes.Y.step, 'lot'); assert.equal(notes.Y.a, null); assert.equal(notes.Y.b, null)
  assert.ok(!JSON.stringify(notes).includes('0.1234') && !JSON.stringify(notes).includes('0.6543'))
  assert.ok(!/\d/.test(standingsTieText(notes.Y, 'X隊')), '說明文字沒有數字')
})

test('舊聯盟（rule=legacy）：只用 勝場 → 總得分；值與名次對不上就不說', () => {
  const mu = [M('P', 'R', 7, 3, 1), M('Q', 'S', 5, 5, 1), M('P', 'S', 3, 7, 2), M('Q', 'R', 4, 6, 2)]
  const rows = [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 2 }, { manager_id: 'R', rank: 3 }, { manager_id: 'S', rank: 4 }]
  const legacy = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots: { P: 0, Q: 9 }, mode: 'official', rule: 'legacy' })
  assert.ok(legacy.P === undefined || ['wins', 'points'].includes(legacy.P.step), '舊規則只會有勝場／總得分')
  const tieMu = [M('P', 'R', 5, 5, 1), M('Q', 'S', 5, 5, 1)]
  const same = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 1 }], matchups: tieMu, isCategory: true, mode: 'official', rule: 'legacy' })
  assert.equal(same.P.step, 'tied')
  const diff = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 2 }], matchups: tieMu, isCategory: true, mode: 'official', rule: 'legacy' })
  assert.deepEqual(diff, {}, '值完全相同卻是不同名次：不是這套規則排的，不說')
  const bad = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 1 }], matchups: [M('P', 'R', 7, 3, 1), M('Q', 'S', 5, 5, 1)], isCategory: true, mode: 'official', rule: 'legacy' })
  assert.deepEqual(bad, {}, '值不同卻名次並列：對不上')
})

test('strict 規則對不上畫面時不再「猜」舊規則（舊聯盟由呼叫端用 rule=legacy 明確指定）', () => {
  const mu = [M('P', 'R', 7, 3, 1), M('Q', 'S', 5, 5, 1), M('P', 'S', 3, 7, 2), M('Q', 'R', 5, 5, 2)]
  const rows = [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 2 }, { manager_id: 'R', rank: 3 }, { manager_id: 'S', rank: 4 }]
  assert.deepEqual(explainStandingsTies({ rows, matchups: mu, isCategory: true, lots: { P: 0, Q: 1 }, mode: 'official', rule: 'strict' }), {})
})

test('季後賽平手：Head-to-head 但沒有例行賽資料、也沒有實際勝者 → 不直接推定高種子勝出', () => {
  const r = playoffTieReason({ rule: 'Head-to-head', aSd: 1, bSd: 4, h2hKnown: false, actualWinnerSd: null })
  assert.equal(r.kind, 'h2h-unknown'); assert.equal(r.winner_sd, null)
  assert.ok(!/勝出/.test(playoffTieText(r)) && /無法判定勝方/.test(playoffTieText(r)))
  assert.equal(playoffTieReason({ rule: 'Head-to-head', aSd: 1, bSd: 4, h2hKnown: false, actualWinnerSd: 4 }).winner_sd, 4)
})

test('歷史賽季：比分相同不一定已結算——0:0、週還沒結束、結束後還沒重算都不算平手', () => {
  const dateOf = (v) => String(v).slice(0, 10)
  const base = { winner_manager_id: null, score_a: 6, score_b: 6, end_date: '2026-09-20', updated_at: '2026-09-21T03:00:00Z', tiebreak_winner_id: null }
  assert.equal(isSettledTiedMatchup(base, '2026-09-22', dateOf), true, '週已結束且結束後重算過')
  assert.equal(isSettledTiedMatchup({ ...base, score_a: 0, score_b: 0, updated_at: '2026-09-10T00:00:00Z' }, '2026-09-22', dateOf), false, '0:0（沒打或沒重算）')
  assert.equal(isSettledTiedMatchup(base, '2026-09-20', dateOf), false, '那一週還沒結束（今天 = 結束日）')
  assert.equal(isSettledTiedMatchup({ ...base, updated_at: '2026-09-20T05:00:00Z' }, '2026-09-22', dateOf), false, '結束後還沒被重算過')
  assert.equal(isSettledTiedMatchup({ ...base, tiebreak_winner_id: 'W' }, '2026-09-20', dateOf), true, '引擎已寫入平手勝者 → 已定案')
  assert.equal(isSettledTiedMatchup({ ...base, winner_manager_id: 'A' }, '2026-09-22', dateOf), false, '已有勝者不是平手')
  assert.equal(isSettledTiedMatchup({ ...base, score_a: 7 }, '2026-09-22', dateOf), false, '比分不同')
})

// ───────── 第二輪審查退回後的回歸測試 ─────────

test('即時戰績：BYE（manager_id_b 為 null、score_b 為 0）比分大於 0 → A 算勝（和 SQL 的 score_a > score_b 一致）', () => {
  const mu = [
    { a: 'X', b: null, scoreA: 3, scoreB: 0, winner: null, isTie: false, week: 1 }, // BYE：X 比分 3 > 0 → 即時 X 勝（勝場 1）
    { a: 'Z', b: 'W', scoreA: 5, scoreB: 2, winner: null, isTie: false, week: 1 },
    { a: 'Z', b: 'Q', scoreA: 4, scoreB: 1, winner: null, isTie: false, week: 2 }, // Z 兩場領先（勝場 2）
  ]
  const rows = [{ manager_id: 'Z', wins: 2, losses: 0, ties: 0, win_pct: 1, rank: 1 }, { manager_id: 'X', wins: 1, losses: 0, ties: 0, win_pct: 1, rank: 2 }]
  const n = explainStandingsTies({ rows, matchups: mu, isCategory: false, mode: 'live' })
  assert.equal(n.Z.step, 'wins')
  assert.deepEqual([n.Z.a, n.Z.b], [2, 1], 'X 的 BYE 領先也要算 1 勝（不能排除 BYE）')
})

test('即時戰績：納入條件含「已有 winner 但 0:0」與「is_tie 但 0:0」的對戰；沒有任何對戰資料時完全不說明', () => {
  // 只有 winner 已設定（比分 0:0）的對戰：SQL 會納入（winner_manager_id IS NOT NULL），勝場要算
  const mu = [{ a: 'X', b: 'W', scoreA: 0, scoreB: 0, winner: 'X', isTie: false, week: 1 }]
  const rows = [{ manager_id: 'X', wins: 1, losses: 0, ties: 0, win_pct: 1, rank: 1 }, { manager_id: 'Y', wins: 1, losses: 0, ties: 0, win_pct: 1, rank: 2 }]
  const n = explainStandingsTies({ rows, matchups: mu, isCategory: false, mode: 'live' })
  assert.equal(n.X.step, 'wins'); assert.deepEqual([n.X.a, n.X.b], [1, 0])
  // 完全沒有對戰：全部第 1、勝率 0，也不能說「完全同分（並列）」
  const none = explainStandingsTies({ rows: [{ manager_id: 'A', wins: 0, losses: 0, ties: 0, win_pct: 0, rank: 1 }, { manager_id: 'B', wins: 0, losses: 0, ties: 0, win_pct: 0, rank: 1 }], matchups: [], isCategory: true, mode: 'live' })
  assert.deepEqual(none, {})
  // 只有 0:0、沒有 winner 的對戰（還沒開打）不算
  const zero = explainStandingsTies({ rows, matchups: [{ a: 'X', b: 'W', scoreA: 0, scoreB: 0, winner: null, isTie: false, week: 1 }], isCategory: false, mode: 'live' })
  assert.deepEqual(zero, {})
})

test('即時戰績：顯示用的三位小數相同、實際勝率不同（51-79 對 47-73）不能當成同分', () => {
  const rows = [
    { manager_id: 'A', wins: 51, losses: 79, ties: 0, win_pct: 0.392, rank: 1 },
    { manager_id: 'B', wins: 47, losses: 73, ties: 0, win_pct: 0.392, rank: 2 },
  ]
  const mu = [{ a: 'A', b: 'B', scoreA: 51, scoreB: 47, winner: null, isTie: false, week: 1 }]
  assert.deepEqual(explainStandingsTies({ rows, matchups: mu, isCategory: true, mode: 'live' }), {})
  // 真的同勝率（50-80 對 25-40）才成組
  const same = explainStandingsTies({ rows: [{ manager_id: 'A', wins: 50, losses: 80, ties: 0, win_pct: 0.385, rank: 1 }, { manager_id: 'B', wins: 25, losses: 40, ties: 0, win_pct: 0.385, rank: 2 }], matchups: [{ a: 'A', b: 'B', scoreA: 50, scoreB: 25, winner: null, isTie: false, week: 1 }], isCategory: true, mode: 'live' })
  assert.equal(same.A.step, 'wins')
})

test('舊規則：勝率相同、總得分不同，資料庫名次卻並列 → 不說（這個案例會進入同分比較）', () => {
  // Fantasy Points：四隊都 1 勝 1 敗；勝場相同，總得分 P 12 > S 11 > Q 7 = R 7
  const mu = [M('P', 'R', 9, 3, 1), M('Q', 'S', 5, 2, 1), M('P', 'S', 3, 9, 2), M('Q', 'R', 2, 4, 2)]
  const ok = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'S', rank: 2 }, { manager_id: 'Q', rank: 3 }, { manager_id: 'R', rank: 3 }], matchups: mu, isCategory: false, mode: 'official', rule: 'legacy' })
  assert.equal(ok.P.step, 'points'); assert.equal(ok.Q.step, 'tied')
  // 值不同（P 12 vs S 11）卻名次並列 → 對不上，整組都不說
  const bad = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'S', rank: 1 }, { manager_id: 'Q', rank: 3 }, { manager_id: 'R', rank: 3 }], matchups: mu, isCategory: false, mode: 'official', rule: 'legacy' })
  assert.deepEqual(bad, {})
  // 名次可能是字串（bigint）：'3' 與 3 視為相同名次
  const mixed = explainStandingsTies({ rows: [{ manager_id: 'P', rank: '1' }, { manager_id: 'S', rank: '2' }, { manager_id: 'Q', rank: '3' }, { manager_id: 'R', rank: 3 }], matchups: mu, isCategory: false, mode: 'official', rule: 'legacy' })
  assert.equal(mixed.Q.step, 'tied')
})

// ───────── 「!」說明視窗（結構化內容）─────────

test('說明視窗內容：每一關都有「用哪一關、雙方的值、補充說明」；抽籤與並列沒有數值（籤號不外洩）', () => {
  const h2h = standingsTieDetail({ step: 'h2h', a: 0.75, b: 0.25, group: 2 }, 'A隊', 'B隊')
  assert.equal(h2h.rule, '例行賽對戰勝率'); assert.deepEqual(h2h.values, ['75%', '25%']); assert.match(h2h.detail, /這兩隊彼此之間/)
  assert.match(standingsTieDetail({ step: 'h2h', a: 0.5, b: 0, group: 3 }, 'A', 'B').detail, /同分的 3 隊/)
  const net = standingsTieDetail({ step: 'lastNet', a: 4, b: -2, group: 2 }, 'A', 'B')
  assert.deepEqual(net.values, ['+4', '−2']); assert.equal(net.rule, '上一週淨分')
  const lot = standingsTieDetail({ step: 'lot', a: null, b: null, group: 2 }, 'A', 'B')
  assert.equal(lot.values, null); assert.ok(!/\d/.test(lot.detail + lot.rule), '抽籤說明沒有數字')
  assert.deepEqual(standingsTieDetail({ step: 'wins', a: 5, b: 4 }, 'A', 'B').values, ['5', '4'])
  assert.equal(standingsTieDetail({ step: 'points', a: 123.456, b: 120 }, 'A', 'B').values[0], '123.46')
  const tied = standingsTieDetail({ step: 'tied', a: null, b: null }, 'A隊', 'B隊')
  assert.equal(tied.values, null); assert.match(tied.detail, /A隊 與 B隊/)
  assert.equal(standingsTieDetail(null, 'A', 'B'), null)
  assert.equal(standingsTieDetail({ step: '???' }, 'A', 'B'), null)
})

test('「!」要顯示的項目：和上一名（本隊排後面）與下一名（本隊排前面）各一項；沒有說明的列回空陣列', () => {
  const nick = { A: '甲', B: '乙', C: '丙', D: '丁' }
  const rows = [
    { manager_id: 'A', tie_note: null },
    { manager_id: 'B', tie_note: { next: 'C', step: 'h2h', a: 0.6, b: 0.4, group: 3 } },
    { manager_id: 'C', tie_note: { next: 'D', step: 'lot', a: null, b: null, group: 3 } },
    { manager_id: 'D', tie_note: null },
  ]
  const of = (i) => tieNoteItems(rows, i, (id) => nick[id])
  assert.deepEqual(of(0), [], '沒有同分的隊伍不顯示「!」')
  assert.deepEqual(of(1).map((x) => [x.role, x.other]), [['ahead', '丙']])
  assert.deepEqual(of(2).map((x) => [x.role, x.other]), [['behind', '乙'], ['ahead', '丁']], '三隊同分的中間那隊兩項都有（先「後於上一名」再「前於下一名」）')
  assert.deepEqual(of(3).map((x) => [x.role, x.other]), [['behind', '丙']], '排在最後的隊伍也看得到自己為什麼在後面')
  assert.deepEqual(of(9), [])
})

// 原始碼檢查要先去掉註解（註解裡寫「key === 'Escape'」之類的字不能算數）
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')

test('說明視窗內容：文字格式與四捨五入（分數、小數）', () => {
  assert.deepEqual(standingsTieDetail({ step: 'h2h', a: 0.6667, b: 0.3333, group: 2 }, 'A', 'B').values, ['66.7%', '33.3%'])
  assert.deepEqual(standingsTieDetail({ step: 'h2h', a: 0.66666667, b: 0.5, group: 2 }, 'A', 'B').values, ['66.7%', '50%'])
  assert.deepEqual(standingsTieDetail({ step: 'lastNet', a: 4.456, b: -2.454, group: 2 }, 'A', 'B').values, ['+4.46', '−2.45'])
  assert.deepEqual(standingsTieDetail({ step: 'lastNet', a: 0, b: -0.004, group: 2 }, 'A', 'B').values, ['0', '0'], '四捨五入成 0 不帶正負號')
  assert.deepEqual(standingsTieDetail({ step: 'wins', a: 5.5, b: 4.25, group: 2 }, 'A', 'B').values, ['5.5', '4.25'])
  assert.deepEqual(standingsTieDetail({ step: 'points', a: 123.4567, b: 120.001, group: 2 }, 'A', 'B').values, ['123.46', '120'])
})

test('抽籤與並列的說明不含任何數字，即使傳進來的 note 帶了籤號（不外洩）', () => {
  const leaky = { step: 'lot', a: 0.123456, b: 0.654321, group: 2 }
  const d = standingsTieDetail(leaky, 'A隊', 'B隊')
  assert.equal(d.values, null)
  assert.ok(!/\d/.test(JSON.stringify(d)), '抽籤的說明不能出現任何數字：' + JSON.stringify(d))
  const t = standingsTieDetail({ step: 'tied', a: 0.5, b: 0.7 }, 'A隊', 'B隊')
  assert.equal(t.values, null); assert.ok(!/\d/.test(t.rule + t.detail))
})

test('tieNoteItems 用的是「傳進來的 rows」：另一份順序不同的陣列會得到不同結果', () => {
  const nick = { A: '甲', B: '乙', C: '丙' }
  const official = [{ manager_id: 'A', tie_note: { next: 'B', step: 'h2h', a: 1, b: 0, group: 2 } }, { manager_id: 'B', tie_note: null }, { manager_id: 'C', tie_note: null }]
  const live = [{ manager_id: 'C', tie_note: null }, { manager_id: 'B', tie_note: { next: 'A', step: 'wins', a: 3, b: 2 } }, { manager_id: 'A', tie_note: null }]
  const nameOf = (id) => nick[id]
  assert.deepEqual(tieNoteItems(official, 0, nameOf).map((x) => [x.role, x.other, x.note.step]), [['ahead', '乙', 'h2h']])
  assert.deepEqual(tieNoteItems(official, 1, nameOf).map((x) => [x.role, x.other]), [['behind', '甲']])
  assert.deepEqual(tieNoteItems(live, 1, nameOf).map((x) => [x.role, x.other, x.note.step]), [['ahead', '甲', 'wins']], '同一個 index 在另一份 rows 裡是不同的隊伍')
  assert.deepEqual(tieNoteItems(live, 2, nameOf).map((x) => [x.role, x.other]), [['behind', '乙']])
  assert.deepEqual(tieNoteItems(live, 0, nameOf), [])
})

test('戰績表：說明不再常駐（去掉註解後的原始碼沒有 tie_note 文字渲染），改由桌面與手機各一個 popover', async () => {
  const { readFileSync } = await import('node:fs')
  const raw = readFileSync(new URL('../src/components/overview/StandingsSection.js', import.meta.url), 'utf8')
  const src = stripComments(raw)
  assert.ok(!/tie_note/.test(src), '戰績表不直接讀 tie_note 來渲染文字（只經過 tieNoteItems 交給 popover）')
  assert.ok(!/standingsTieText/.test(src), '不再直接渲染說明句子')
  assert.ok(!/tie-note/.test(src), '沒有任何常駐說明的 testid（換名字繞過也會被上面兩項擋下）')
  assert.equal((src.match(/<TieNotePopover/g) || []).length, 2, '桌面與手機各一個「!」')
})

test('TieNotePopover：Esc 在捕獲階段處理（手機版外層 span 會 stopPropagation）、面板內捲動不關閉、焦點管理', async () => {
  const { readFileSync } = await import('node:fs')
  const src = stripComments(readFileSync(new URL('../src/components/overview/TieNotePopover.js', import.meta.url), 'utf8'))
  assert.match(src, /key !== 'Escape'/, '有 Esc 關閉')
  // 焦點決策（Esc 要不要還焦點、Tab 陷阱往哪走）在 lib/client/popoverFocus.js，行為由 tests/popover-focus.test.mjs 直接測；這裡只確認元件有用它
  assert.match(src, /shouldRestoreFocus\(/); assert.match(src, /nextTrapTarget\(/)
  assert.match(src, /addEventListener\('keydown', onKey, true\)/, 'keydown 要用捕獲階段（冒泡階段會被外層 stopPropagation 擋掉）')
  assert.match(src, /removeEventListener\('keydown', onKey, true\)/, '清除也要用同樣的捕獲階段參數')
  assert.match(src, /panel\.current\.contains\(e\.target\)\) return/, '面板自己的捲動不關閉面板')
  assert.match(src, /placePopover\(/, '定位用共用的純函式（有視窗內夾住與 max-height）')
  assert.match(src, /maxHeight: pos\.maxHeight/); assert.match(src, /overflowY: 'auto'/)
  assert.match(src, /tabIndex=\{-1\}/); assert.match(src, /panel\.current\?\.focus\(/, '開啟後焦點移進面板')
  assert.match(src, /aria-haspopup="dialog"/); assert.match(src, /aria-expanded=\{open\}/); assert.match(src, /createPortal/)
})
