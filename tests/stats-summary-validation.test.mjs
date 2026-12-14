import test from 'node:test'
import assert from 'node:assert/strict'

// #222：不需要登入的 summary API 要先驗證 time_window（白名單）與 league_id（uuid），錯的回 400，不碰資料庫。
const { statsSummaryResponse } = await import('../src/lib/server/statsSummary.js')
const req = (qs) => new Request(`http://localhost/api/playerStats/batting-summary?${qs}`)

test('未知的 time_window → 400', async () => {
  const r = await statsSummaryResponse(req('time_window=hack%20' + Math.random()), 'batting')
  assert.equal(r.status, 400)
})
test('league_id 不是 uuid → 400', async () => {
  const r = await statsSummaryResponse(req('time_window=2027%20Season&league_id=not-a-uuid'), 'batting')
  assert.equal(r.status, 400)
})
