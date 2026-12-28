import test, { mock, after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, quiet } from './fake-postgrest.mjs'

// /api/cron/rating-settle（#484 PR 3）：密鑰驗證、總開關預設關閉、真的 repo 對資料庫送出的查詢與寫入形狀。
// 假資料庫（fake-postgrest）的寫入不會改動資料表，所以這裡只驗證「送了什麼」（寫入是一次 rpc rating_apply_replay）；結算邏輯本身見 rating-settle.test.mjs。

const db = installFakeDb()
after(() => db.restore())
process.env.CPBL_INGEST_SECRET = 'test-secret'
const { GET } = await import('../src/app/api/cron/rating-settle/route.js')

const call = (headers = {}) => GET(new Request('http://localhost/api/cron/rating-settle', { headers }))
const authed = { authorization: 'Bearer test-secret' }
const on = [{ key: 'rating_enabled', value_bool: true, updated_at: '2026-12-28T00:00:00Z' }]

const reset = (tables = {}) => {
  db.calls.length = 0
  db.tables = { system_settings: [], league_matchups: [], league_settings: [], test_league: [], manager_rating_history: [], manager_ratings: [], cron_business_runs: [], ...tables }
}
const writes = (table, method) => db.calls.filter((c) => c.table === table && c.method === method)

// select 欄位清單裡有 id（任何位置、逗號後可有空白；\s 要有反斜線，少了會變成字面的 s）
const SELECT_HAS_ID = /(^|,\s*)id(,|$)/

test('沒帶密鑰或密鑰錯誤：401，什麼都不查', async () => {
  reset()
  assert.equal((await call()).status, 401)
  assert.equal((await call({ authorization: 'Bearer wrong' })).status, 401)
  assert.equal(db.calls.length, 0)
})

test('總開關預設關閉（沒有 rating_enabled 這一列）：200 skipped，不讀對戰、不寫積分表，只記一筆 cron_business_runs', async () => {
  reset()
  const res = await call(authed)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.success, true)
  assert.equal(body.skipped, 'disabled')
  assert.equal(db.calls.some((c) => ['league_matchups', 'manager_rating_history', 'manager_ratings'].includes(c.table)), false)
  const logs = writes('cron_business_runs', 'POST')
  assert.equal(logs.length, 1)
  assert.equal(logs[0].body.jobname, 'rating-settle')
  assert.equal(logs[0].body.ok, true)
})

test('開關寫 false 也是關閉', async () => {
  reset({ system_settings: [{ key: 'rating_enabled', value_bool: false, updated_at: 'x' }] })
  const body = await (await call(authed)).json()
  assert.equal(body.skipped, 'disabled')
  assert.equal(db.calls.some((c) => c.table === 'league_matchups'), false)
})

test('開啟後：用真的 repo 讀對戰（結束日範圍、排除輪空、排序）並寫入歷史與戰績分', async () => {
  reset({
    system_settings: on,
    league_matchups: [
      { id: 'm1', league_id: 'L1', week_number: 1, week_type: 'regular_season', end_date: '2027-04-05', manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A', is_tie: false, score_a: 6, score_b: 4, tie_categories_count: 0 },
      { id: 'm2', league_id: 'L1', week_number: 1, week_type: 'regular_season', end_date: '2027-04-05', manager_id_a: 'ZZ-C', manager_id_b: null, winner_manager_id: null, is_tie: false, score_a: 0, score_b: 0, tie_categories_count: 0 },
      { id: 'old', league_id: 'L1', week_number: 9, week_type: 'regular_season', end_date: '2026-09-01', manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A', is_tie: false, score_a: 6, score_b: 4, tie_categories_count: 0 },
    ],
    league_settings: [{ league_id: 'L1', scoring_type: 'Head-to-Head' }],
  })
  db.rpc = { rating_apply_replay: (args) => ({ status: 'applied', deleted: 0, inserted: args.p_history.length, upserted: args.p_upsert.length, removed: 0 }) }
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-04-05T16:30:00Z') }) // 台灣 2027-04-06 00:30
  let res
  try {
    res = await quiet(() => call(authed))
  } finally {
    mock.timers.reset()
    db.rpc = {}
  }
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.success, true)
  assert.equal(body.matchups, 1)
  assert.equal(body.players, 2)
  assert.equal(body.fromBatch, '2027-04-05')

  const read = db.calls.find((c) => c.table === 'league_matchups' && c.method === 'GET')
  const p = new URLSearchParams(read.params)
  assert.deepEqual(p.getAll('end_date').sort(), ['gte.2027-01-01', 'lt.2027-04-06'])
  assert.equal(p.get('manager_id_b'), 'not.is.null')
  assert.equal(p.get('order'), 'end_date.asc,id.asc')

  // 寫入只有一個入口：rpc rating_apply_replay（單一資料庫交易），不再有分開的 POST／DELETE 請求
  assert.equal(writes('manager_rating_history', 'POST').length, 0)
  assert.equal(writes('manager_rating_history', 'DELETE').length, 0)
  assert.equal(writes('manager_ratings', 'POST').length, 0)
  const rpcCalls = db.calls.filter((c) => c.table === 'rating_apply_replay')
  assert.equal(rpcCalls.length, 1)
  assert.equal(rpcCalls[0].method, 'POST')
  const args = rpcCalls[0].body
  assert.deepEqual(Object.keys(args).sort(), ['p_expected_count', 'p_expected_max_id', 'p_from_date', 'p_history', 'p_remove', 'p_upsert'])
  assert.equal(args.p_expected_count, 0)
  assert.equal(args.p_expected_max_id, 0)
  assert.equal(args.p_from_date, '2027-04-05')
  assert.equal(args.p_history.length, 2)
  assert.deepEqual(args.p_history.map((r) => r.manager_id).sort(), ['ZZ-A', 'ZZ-B'])
  assert.equal(args.p_history[0].matchup_id, 'm1')
  assert.equal(args.p_upsert.length, 2)
  const a = args.p_upsert.find((r) => r.manager_id === 'ZZ-A')
  assert.equal(a.games, 1)
  assert.ok(a.rating > 500)
  assert.deepEqual(args.p_remove, [])
  // 讀取已存的歷史時要帶 id（讀取指紋用）
  const histRead = db.calls.find((c) => c.table === 'manager_rating_history' && c.method === 'GET')
  assert.match(new URLSearchParams(histRead.params).get('select'), SELECT_HAS_ID)
  assert.equal(writes('cron_business_runs', 'POST')[0].body.ok, true)
})

test('SELECT_HAS_ID：不論 id 在欄位清單的哪個位置都抓得到，沒有 id 就不通過', () => {
  for (const ok of ['id,matchup_id', 'matchup_id,id', 'matchup_id, id, manager_id', 'id', 'a,\tid,b']) {
    assert.match(ok, SELECT_HAS_ID, ok)
  }
  for (const bad of ['matchup_id,manager_id', 'valid,x', 'idx,y', 'matchup_id,bid', '', 'a,paid']) {
    assert.doesNotMatch(bad, SELECT_HAS_ID, bad)
  }
})

test('資料庫回 stale（讀取後資料被別的結算改過）：重新讀取、重放一次；仍 stale 就略過本次，200 且不算失敗', async () => {
  reset({
    system_settings: on,
    league_matchups: [
      { id: 'm1', league_id: 'L1', week_number: 1, week_type: 'regular_season', end_date: '2027-04-05', manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A', is_tie: false, score_a: 6, score_b: 4, tie_categories_count: 0 },
    ],
    league_settings: [{ league_id: 'L1', scoring_type: 'Head-to-Head' }],
  })
  db.rpc = { rating_apply_replay: () => ({ status: 'stale' }) }
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-04-05T16:30:00Z') })
  let res
  try {
    res = await quiet(() => call(authed))
  } finally {
    mock.timers.reset()
    db.rpc = {}
  }
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.success, true)
  assert.equal(body.deferred, 'stale')
  assert.equal(db.calls.filter((c) => c.table === 'rating_apply_replay').length, 2, '最多重試一次')
  const log = writes('cron_business_runs', 'POST')[0].body
  assert.equal(log.ok, true)
  assert.match(log.detail, /重新比對/)
})

test('讀取失敗：500，記一筆 ok=false 到 cron_business_runs，不寫積分表', async () => {
  reset({ system_settings: on, league_matchups: 'ERROR' })
  const res = await quiet(() => call(authed))
  assert.equal(res.status, 500)
  assert.equal((await res.json()).success, false)
  assert.equal(writes('manager_rating_history', 'POST').length, 0)
  const log = writes('cron_business_runs', 'POST')[0].body
  assert.equal(log.ok, false)
  assert.equal(log.jobname, 'rating-settle')
})
