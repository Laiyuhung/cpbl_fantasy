import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'

// #222：不需要登入的 summary API 要先驗證 time_window（白名單）與 league_id（uuid），錯的回 400，不碰資料庫。
// 驗證在 player 領域的 getSummaryStats（#320），兩支 route 都經過它。
const db = installFakeDb()
after(() => db.restore())
const { GET: battingGet } = await import('../src/app/api/playerStats/batting-summary/route.js')
const { GET: pitchingGet } = await import('../src/app/api/playerStats/pitching-summary/route.js')
const req = (path, qs) => new Request(`http://localhost/api/playerStats/${path}?${qs}`)

for (const [path, GET] of [['batting-summary', battingGet], ['pitching-summary', pitchingGet]]) {
  test(`${path}：未知的 time_window → 400，不查資料庫`, async () => {
    db.calls.length = 0
    const r = await GET(req(path, 'time_window=hack%20' + Math.random()))
    assert.equal(r.status, 400)
    assert.deepEqual(await r.json(), { success: false, error: '不支援的時間區間' })
    assert.equal(db.calls.length, 0)
  })
  test(`${path}：league_id 不是 uuid → 400，不查資料庫`, async () => {
    db.calls.length = 0
    const r = await GET(req(path, 'time_window=2027%20Season&league_id=not-a-uuid'))
    assert.equal(r.status, 400)
    assert.deepEqual(await r.json(), { success: false, error: '聯盟編號格式不正確' })
    assert.equal(db.calls.length, 0)
  })
}

test('batting-summary：合法參數回 { success, stats }，查的是 v_batting_summary', async () => {
  db.tables = { v_batting_summary: [{ player_id: 1, time_window: '2027 Season', avg: 0.3 }] }
  const r = await battingGet(req('batting-summary', 'time_window=2027%20Season'))
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { success: true, stats: [{ player_id: 1, time_window: '2027 Season', avg: 0.3 }] })
})
