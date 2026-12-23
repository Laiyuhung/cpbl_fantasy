// 同分／平手說明的伺服器端（讀資料、掛到戰績列與季後賽節點）。假資料庫，不連真實服務。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'

const db = installFakeDb()
after(() => db.restore())
const { addStandingsTieNotes, addPlayoffTieReasons } = await import('../src/lib/server/domains/standings/tieNotes.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = (week, a, b, sa, sb, over = {}) => ({ league_id: L, week_type: 'regular_season', week_number: week, manager_id_a: a, manager_id_b: b, score_a: sa, score_b: sb, winner_manager_id: sa === sb ? null : (sa > sb ? a : b), is_tie: sa === sb, tie_categories_count: 0, ...over })

function setup({ settings = { league_id: L, scoring_type: 'Head-to-Head', playoff_tie_breaker: 'Head-to-head' }, matchups = [], lots = {} } = {}) {
  db.tables = {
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
