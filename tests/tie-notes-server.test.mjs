// 同分／平手說明的伺服器端（讀資料、掛到戰績列與季後賽節點）。假資料庫，不連真實服務。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'

const db = installFakeDb()
after(() => db.restore())
const { addStandingsTieNotes, addPlayoffTieReasons } = await import('../src/lib/server/domains/standings/tieNotes.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = (week, a, b, sa, sb, over = {}) => ({ league_id: L, week_type: 'regular_season', week_number: week, manager_id_a: a, manager_id_b: b, score_a: sa, score_b: sb, winner_manager_id: sa === sb ? null : (sa > sb ? a : b), is_tie: sa === sb, tie_categories_count: 0, ...over })

function setup({ settings = { league_id: L, scoring_type: 'Head-to-Head', playoff_tie_breaker: 'Head-to-head' }, matchups = [], lots = {}, legacy = [], archived = [] } = {}) {
  db.tables = {
    standings_rank_legacy: legacy,
    archived_leagues: archived,
    league_settings: [settings],
    league_matchups: matchups,
    league_members: Object.entries(lots).map(([manager_id, tiebreak_lot]) => ({ league_id: L, manager_id, tiebreak_lot })),
  }
  db.calls.length = 0
}

test('沒有同勝率的列：不查資料庫，tie_note 都是 null', async () => {
  setup()
  const rows = [{ manager_id: 'A', win_pct: 0.6, rank: 1 }, { manager_id: 'B', win_pct: 0.4, rank: 2 }]
  const out = await addStandingsTieNotes(L, rows, 'official')
  assert.deepEqual(out.map((r) => r.tie_note), [null, null])
  assert.equal(db.calls.length, 0, '沒有同分就不多打資料庫')
})

test('正式戰績：同勝率 → 依對戰結果給說明，掛在排在前面的那一隊；其他列 null', async () => {
  // A 贏 B（類別 6:4）；C 贏 D；再各自對另一組打平 → A、B 同勝率？用最小例子：A-B 6:4、B-A 5:5…（見斷言）
  setup({
    matchups: [M(1, 'A', 'B', 6, 4), M(2, 'A', 'B', 4, 6), M(1, 'C', 'D', 7, 3)],
    lots: { A: 0.2, B: 0.1, C: 0.9, D: 0.1 },
  })
  // A、B：各 10 勝 10 敗（同勝率），例行賽彼此 6:4＋4:6 → 對戰勝率各 50%（相同）→ 上一週（第 2 週）淨分：A −2、B +2 → B 在前
  const rows = [{ manager_id: 'C', win_pct: 0.7, rank: 1 }, { manager_id: 'B', win_pct: 0.5, rank: 2 }, { manager_id: 'A', win_pct: 0.5, rank: 3 }, { manager_id: 'D', win_pct: 0.3, rank: 4 }]
  const out = await addStandingsTieNotes(L, rows, 'official')
  const byId = Object.fromEntries(out.map((r) => [r.manager_id, r.tie_note]))
  assert.equal(byId.C, null); assert.equal(byId.A, null); assert.equal(byId.D, null)
  assert.equal(byId.B.next, 'A'); assert.equal(byId.B.step, 'lastNet')
  assert.deepEqual([byId.B.a, byId.B.b], [2, -2])
})

test('讀取失敗：只記錄、戰績表照常（tie_note 全為 null，不丟錯）', async () => {
  setup({ matchups: [] })
  db.tables.league_matchups = 'ERROR'
  const rows = [{ manager_id: 'A', win_pct: 0.5, rank: 1 }, { manager_id: 'B', win_pct: 0.5, rank: 1 }]
  const realErr = console.error; console.error = () => {}
  try {
    const out = await addStandingsTieNotes(L, rows, 'live')
    assert.equal(out.length, 2); assert.ok(out.every((r) => r.tie_note === null))
    assert.equal(out[0].manager_id, 'A', '原本的欄位都保留')
  } finally { console.error = realErr }
})

const node = (over = {}) => ({ key: 'R1G1N1', kind: 'match', tiebreak: true, winner_sd: 1, a: { sd: 1, mgr: 'A' }, b: { sd: 4, mgr: 'B' }, ...over })

test('季後賽平手：Higher seed wins → 種子高的勝，不查例行賽', async () => {
  setup({ settings: { league_id: L, playoff_tie_breaker: 'Higher seed wins' } })
  const out = await addPlayoffTieReasons(L, [node()])
  assert.equal(out[0].tb_reason.kind, 'seed'); assert.equal(out[0].tb_reason.winner_sd, 1)
  assert.ok(!db.calls.some((c) => c.table === 'league_matchups'), '這個規則不用看對戰')
})

test('季後賽平手：Head-to-head → 讀例行賽雙方對戰勝場；沒有平手的節點原樣回傳', async () => {
  setup({ matchups: [M(1, 'A', 'B', 3, 7), M(2, 'B', 'A', 4, 6), M(3, 'A', 'B', 2, 8)] }) // B 贏 2 場、A 贏 1 場
  const plain = { key: 'R1G2N1', kind: 'match', tiebreak: false, a: { sd: 2, mgr: 'C' }, b: { sd: 3, mgr: 'D' } }
  const out = await addPlayoffTieReasons(L, [node({ winner_sd: 4 }), plain])
  assert.equal(out[0].tb_reason.kind, 'h2h')
  assert.deepEqual([out[0].tb_reason.h2h_a, out[0].tb_reason.h2h_b], [1, 2])
  assert.equal(out[0].tb_reason.winner_sd, 4, '對戰勝場較多的 #4 勝出（不是種子高的 #1）')
  assert.equal(out[1], plain, '沒有平手的節點不動')
})

test('季後賽平手：引擎算出的勝者和依規則推算的不一致 → 只說結果，不亂講理由', async () => {
  setup({ settings: { league_id: L, playoff_tie_breaker: 'Higher seed wins' } })
  const out = await addPlayoffTieReasons(L, [node({ winner_sd: 4 })]) // 規則會推出 #1，但引擎說 #4
  assert.equal(out[0].tb_reason.kind, 'unknown'); assert.equal(out[0].tb_reason.winner_sd, 4)
})

test('季後賽平手：Head-to-head 但完全沒有例行賽資料（例如舊聯盟）→ 不亂編勝場', async () => {
  setup({ matchups: [] })
  const out = await addPlayoffTieReasons(L, [node({ winner_sd: 1 })])
  assert.equal(out[0].tb_reason.kind, 'h2h-unknown')
})

test('正式戰績：standings_rank_legacy 有這個聯盟 → 用舊規則（勝場 → 總得分），不編對戰／抽籤的原因；沒有那筆資料就用嚴格規則（不會說出舊規則的原因）', async () => {
  // Fantasy Points 計分：四隊都是 1 勝 1 敗（同勝率）；勝場相同，總得分 P 12 > S 11 > Q 7 = R 7
  const matchups = [M(1, 'P', 'R', 9, 3), M(1, 'Q', 'S', 5, 2), M(2, 'P', 'S', 3, 9), M(2, 'Q', 'R', 2, 4)]
  const settings = { league_id: L, scoring_type: 'Head-to-Head Fantasy Points', playoff_tie_breaker: 'Higher seed wins' }
  const rows = [{ manager_id: 'P', win_pct: 0.5, rank: 1 }, { manager_id: 'S', win_pct: 0.5, rank: 2 }, { manager_id: 'Q', win_pct: 0.5, rank: 3 }, { manager_id: 'R', win_pct: 0.5, rank: 3 }]
  setup({ settings, matchups, lots: { P: 0, Q: 0, R: 0, S: 0 }, legacy: [{ league_id: L, manager_id: 'P', rank: 1 }] })
  const byId = Object.fromEntries((await addStandingsTieNotes(L, rows, 'official')).map((r) => [r.manager_id, r.tie_note]))
  assert.equal(byId.P.step, 'points'); assert.deepEqual([byId.P.a, byId.P.b], [12, 11])
  assert.equal(byId.S.step, 'points'); assert.deepEqual([byId.S.a, byId.S.b], [11, 7])
  assert.equal(byId.Q.step, 'tied', '勝場、總得分都相同且資料庫名次並列')
  // 同樣的畫面但這個聯盟不在 standings_rank_legacy（嚴格規則的聯盟）：名次有並列、也對不上嚴格規則 → 不說
  setup({ settings, matchups, lots: { P: 0, Q: 0, R: 0, S: 0 } })
  const strict = await addStandingsTieNotes(L, rows, 'official')
  assert.ok(strict.every((r) => r.tie_note === null), '沒有舊名次資料就不能套用舊規則')
})

test('正式戰績：封存聯盟（戰績來自封存表，規則不明）→ 不說明', async () => {
  setup({ matchups: [M(1, 'A', 'B', 5, 5)], lots: { A: 1, B: 0 }, archived: [{ league_id: L }] })
  const out = await addStandingsTieNotes(L, [{ manager_id: 'A', win_pct: 0.5, rank: 1 }, { manager_id: 'B', win_pct: 0.5, rank: 2 }], 'official')
  assert.ok(out.every((r) => r.tie_note === null))
})

test('正式戰績：抽籤那一關的 tie_note 不含籤號', async () => {
  setup({ matchups: [M(1, 'A', 'B', 5, 5)], lots: { A: 0.987654, B: 0.123456 } })
  const out = await addStandingsTieNotes(L, [{ manager_id: 'A', win_pct: 0.5, rank: 1 }, { manager_id: 'B', win_pct: 0.5, rank: 2 }], 'official')
  assert.equal(out[0].tie_note.step, 'lot')
  assert.ok(!JSON.stringify(out).includes('0.9876') && !JSON.stringify(out).includes('0.1234'))
})

test('季後賽：引擎把勝者寫回 tiebreak_winner_id 之後 tiebreak 變 false，說明仍然要有（寫回前後兩種都涵蓋）', async () => {
  setup({ settings: { league_id: L, playoff_tie_breaker: 'Higher seed wins' } })
  const before = node({ tiebreak: true, score_a: 7, score_b: 7, winner_sd: 1 })
  const after = node({ tiebreak: false, score_a: 7, score_b: 7, winner_sd: 1 })
  const notTied = node({ tiebreak: false, score_a: 8, score_b: 6, winner_sd: 1 })
  const unplayed = node({ tiebreak: false, score_a: 0, score_b: 0, winner_sd: null })
  const out = await addPlayoffTieReasons(L, [before, after, notTied, unplayed])
  assert.equal(out[0].tb_reason.winner_sd, 1)
  assert.equal(out[1].tb_reason.winner_sd, 1, '寫回之後（tiebreak=false、比分相同且已有勝者）也要有說明')
  assert.equal(out[2].tb_reason, undefined, '比分不同不是平手')
  assert.equal(out[3].tb_reason, undefined, '還沒打（0:0、沒有勝者）不是平手')
})

test('即時戰績：封存聯盟也不說明（即時排名同樣讀封存表，規則不明）；沒有任何對戰資料時也不說明', async () => {
  const live = [{ manager_id: 'A', wins: 5, losses: 5, ties: 0, win_pct: 0.5, rank: 1 }, { manager_id: 'B', wins: 4, losses: 4, ties: 0, win_pct: 0.5, rank: 2 }]
  setup({ matchups: [M(1, 'A', 'B', 5, 4)], archived: [{ league_id: L }] })
  assert.ok((await addStandingsTieNotes(L, live, 'live')).every((r) => r.tie_note === null), '封存聯盟的即時戰績不說明')
  setup({ matchups: [M(1, 'A', 'B', 5, 4)] })
  const ok = await addStandingsTieNotes(L, live, 'live')
  assert.equal(ok[0].tie_note.step, 'wins', '非封存聯盟照常說明')
  setup({ matchups: [] })
  const flat = [{ manager_id: 'A', wins: 0, losses: 0, ties: 0, win_pct: 0, rank: 1 }, { manager_id: 'B', wins: 0, losses: 0, ties: 0, win_pct: 0, rank: 1 }]
  assert.ok((await addStandingsTieNotes(L, flat, 'live')).every((r) => r.tie_note === null), '沒有對戰：不說「並列」')
})
