import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'
import { buildCurve, buildRecent, recentRefs, groupByDay, dayChange, CURVE_MAX_POINTS, RECENT_DAYS } from '../src/lib/shared/ratingPersonal.js'

// 假資料庫與動態 import 必須放在所有 test() 之前：Node 22 的頂層 after() 會在「頂層 await 期間已排入的測試跑完」時就觸發，
// 若放在中間，後面的服務測試會在 db.restore() 之後才執行而連到真的網路（CI 是 Node 22，會失敗）。
const db = installFakeDb()
after(() => db.restore())
const { getMyRating } = await import('../src/lib/server/domains/rating/index.js')

// 個人積分頁（#484 PR 8）：純函式與 GET /api/ratings/me 的服務。只用 ZZ 假資料。
const L1 = '00000000-0000-4000-8000-0000000000a1'
const L2 = '00000000-0000-4000-8000-0000000000a2'
const ME = '00000000-0000-4000-8000-000000000001'
const OPP1 = '00000000-0000-4000-8000-000000000002'
const OPP2 = '00000000-0000-4000-8000-000000000003'
const STRANGER = '00000000-0000-4000-8000-000000000009'

// 4/04：L1 贏 +9；4/11：同一天兩個聯盟各一場（L1 輸 −5、L2 贏 +6），錨點拉回 +1 只記在第一列
const history = [
  { id: 1, matchup_id: 'm1', manager_id: ME, opponent_id: OPP1, league_id: L1, week_number: 1, batch_date: '2027-04-04', rating_before: 500, games_before: 0, delta: 9, anchor_pull: 0, playoff: false, result: 'win' },
  { id: 2, matchup_id: 'm2', manager_id: ME, opponent_id: OPP1, league_id: L1, week_number: 2, batch_date: '2027-04-11', rating_before: 509, games_before: 1, delta: -5, anchor_pull: 1, playoff: false, result: 'loss' },
  { id: 3, matchup_id: 'm3', manager_id: ME, opponent_id: OPP2, league_id: L2, week_number: 2, batch_date: '2027-04-11', rating_before: 509, games_before: 1, delta: 6, anchor_pull: 0, playoff: true, result: 'win' },
]

test('buildCurve：每個結算日一點；一天的總變動＝Σ(delta＋拉回)；場數＝當天開始前＋當天對戰數', () => {
  const { start, points } = buildCurve([...history].reverse()) // 傳入順序不影響
  assert.equal(start, 500)
  assert.deepEqual(points, [
    { date: '2027-04-04', rating: 509, change: 9, games: 1 },
    { date: '2027-04-11', rating: 511, change: 2, games: 3 }, // 509 + (−5 + 1) + 6 = 511
  ])
})

test('buildCurve：沒有歷史 → 起點 500、沒有點；超過上限只留最近的', () => {
  assert.deepEqual(buildCurve([]), { start: 500, points: [] })
  assert.deepEqual(buildCurve(null), { start: 500, points: [] })
  const many = Array.from({ length: CURVE_MAX_POINTS + 5 }, (_, i) => ({ id: i + 1, batch_date: `2027-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, rating_before: 500, games_before: i, delta: 1, anchor_pull: 0 }))
  const { points } = buildCurve(many)
  assert.equal(points.length, CURVE_MAX_POINTS)
  assert.equal(points[points.length - 1].games, CURVE_MAX_POINTS + 5)
})

test('buildCurve：起點用第一個結算日開始前的分數（例如季末拉回後的值）', () => {
  assert.equal(buildCurve([{ ...history[0], rating_before: 487.5 }]).start, 487.5)
})

test('dayChange 與 groupByDay：壞資料（null、非數字）當 0，不丟例外', () => {
  assert.equal(dayChange([{ delta: null, anchor_pull: 'x' }, { delta: '2.5', anchor_pull: undefined }]), 2.5)
  assert.deepEqual(groupByDay([{ batch_date: '2027-04-11T00:00:00Z', id: 2 }, { batch_date: '2027-04-11', id: 1 }]).map((d) => [d.date, d.rows.map((r) => r.id)]), [['2027-04-11', [1, 2]]])
})

test('buildRecent：新的在前；暱稱用聯盟內暱稱、找不到時用預設；季後賽與拉回有標示', () => {
  const recent = buildRecent(history, {
    leagueNames: new Map([[L1, 'ZZ聯盟一'], [L2, 'ZZ聯盟二']]),
    nicknames: new Map([[`${L1}|${OPP1}`, 'ZZ對手一']]),
  })
  assert.deepEqual(recent.map((d) => [d.date, d.change, d.pull]), [['2027-04-11', 2, 1], ['2027-04-04', 9, 0]])
  assert.deepEqual(recent[0].games.map((g) => [g.leagueName, g.opponent, g.weekNumber, g.result, g.playoff, g.delta]), [
    ['ZZ聯盟一', 'ZZ對手一', 2, 'loss', false, -5],
    ['ZZ聯盟二', '對手', 2, 'win', true, 6], // L2 沒有暱稱資料：預設「對手」
  ])
  assert.equal(buildRecent([{ ...history[0], result: 'weird' }])[0].games[0].result, 'tie', '不認得的結果當和局，不丟例外')
  assert.equal(buildRecent(Array.from({ length: 30 }, (_, i) => ({ id: i, batch_date: `2027-05-${String(i + 1).padStart(2, '0')}`, delta: 1 }))).length, RECENT_DAYS)
})

test('recentRefs：只列最近幾天用到的聯盟與對手', () => {
  const refs = recentRefs(history, 1)
  assert.deepEqual(refs.leagueIds.sort(), [L1, L2].sort())
  assert.deepEqual(refs.opponentIds.sort(), [OPP1, OPP2].sort())
  assert.deepEqual(recentRefs(history.slice(0, 1)).opponentIds, [OPP1])
})


beforeEach(() => {
  db.calls.length = 0
  db.tables = {
    manager_ratings: [
      { manager_id: ME, rating: 511, games: 3, last_batch_date: '2027-04-11' },
      { manager_id: STRANGER, rating: 900, games: 40, last_batch_date: '2027-04-11' },
    ],
    manager_rating_history: [...history, { id: 9, matchup_id: 'x', manager_id: STRANGER, opponent_id: OPP1, league_id: L1, week_number: 1, batch_date: '2027-04-04', rating_before: 900, games_before: 39, delta: 3, anchor_pull: 0, playoff: false, result: 'win' }],
    league_settings: [{ league_id: L1, league_name: 'ZZ聯盟一', scoring_type: 'Head-to-Head' }, { league_id: L2, league_name: 'ZZ聯盟二' }],
    league_members: [
      { league_id: L1, manager_id: OPP1, nickname: 'ZZ對手一', email_address: 'zz@example.test' },
      { league_id: L2, manager_id: OPP2, nickname: 'ZZ對手二' },
      { league_id: L1, manager_id: ME, nickname: 'ZZ自己' },
    ],
  }
})
const call = (id = ME) => quiet(() => requestScope(() => getMyRating(id)))

test('GET /api/ratings/me：自己的積分、等級、曲線與最近變動；不含別人的歷史', async () => {
  const out = await call()
  assert.equal(out.success, true)
  assert.equal(out.hasData, true)
  assert.deepEqual(out.me, { rating: 511, games: 3, tier: 'silver' }) // 只有 3 場也直接有等級
  assert.equal(out.start, 500)
  assert.deepEqual(out.curve.map((p) => [p.date, p.rating]), [['2027-04-04', 509], ['2027-04-11', 511]])
  assert.deepEqual(out.recent[0].games.map((g) => [g.leagueName, g.opponent]), [['ZZ聯盟一', 'ZZ對手一'], ['ZZ聯盟二', 'ZZ對手二']])
  assert.equal(out.recent.flatMap((d) => d.games).length, 3)
})

test('不外洩個資：沒有 manager_id、email、別人的分數', async () => {
  const text = JSON.stringify(await call())
  assert.doesNotMatch(text, /email|example\.test|manager_id|opponent_id|"900"|900/)
  for (const id of [ME, OPP1, OPP2, STRANGER]) assert.doesNotMatch(text, new RegExp(id))
})

test('新帳號（沒有積分列、沒有歷史）：hasData: false、500 分、白銀（沒有定位中），不查聯盟名稱與暱稱', async () => {
  db.tables.manager_ratings = []
  db.tables.manager_rating_history = []
  const out = await call()
  assert.deepEqual(out, { success: true, hasData: false, me: { rating: 500, games: 0, tier: 'silver' }, start: 500, curve: [], recent: [] })
  const tables = new Set(db.calls.map((c) => c.table))
  assert.equal(tables.has('league_settings'), false)
  assert.equal(tables.has('league_members'), false)
})

test('讀取只查自己：歷史表的查詢帶 manager_id 條件', async () => {
  await call()
  const h = db.calls.find((c) => c.table === 'manager_rating_history')
  assert.ok(h, '有讀歷史')
  assert.match(JSON.stringify(h), new RegExp(ME))
})
