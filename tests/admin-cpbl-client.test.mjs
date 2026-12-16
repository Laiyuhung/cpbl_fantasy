import test from 'node:test'
import assert from 'node:assert/strict'
import * as api from '../src/lib/client/api/adminCpbl.js'

function mock(body = { success: true }, status = 200) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: status < 400, status, json: async () => body } }
  return calls
}

test('網址、方法、參數與 body 對得上伺服器', async () => {
  const calls = mock()
  await api.listSchedule({ from: '2026-04-01', to: '2026-04-02' })
  await api.deleteScheduleGame('U1')
  await api.updateScheduleScore({ uuid: 'U1', away_team_score: 3 })
  await api.getStartingLineup('2026-04-01', 2)
  await api.getGameRegistered({ date: '2026-04-01', team: '樂天桃猿' })
  await api.transAutoAction({ action: 'run', apply: false })
  await api.refreshMatchupScores({ keepalive: true })
  await api.getScrapeCredits()
  await api.listBoxGames({ season: '2026', team: '' })
  assert.equal(calls[0].url, '/api/admin/cpbl-schedule?from=2026-04-01&to=2026-04-02')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[1].url, '/api/admin/cpbl-schedule?uuid=U1')
  assert.equal(calls[1].init.method, 'DELETE')
  assert.equal(calls[2].url, '/api/admin/cpbl-schedule/score')
  assert.equal(calls[2].init.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[2].init.body), { uuid: 'U1', away_team_score: 3 })
  assert.match(calls[3].url, /^\/api\/admin\/starting-lineup\?/)
  assert.ok(calls[4].url.startsWith('/api/admin/stats-entry/game-registered?'))
  assert.equal(calls[5].url, '/api/admin/cpbl-transactions/auto')
  assert.deepEqual(JSON.parse(calls[5].init.body), { action: 'run', apply: false })
  assert.equal(calls[6].url, '/api/admin/update-matchup-scores')
  assert.equal(calls[6].init.method, 'POST')
  assert.equal(calls[6].init.keepalive, true)
  assert.equal(calls[7].init.cache, 'no-store')
  assert.equal(calls[8].url, '/api/admin/cpbl-box-games?season=2026') // 空字串不帶
})

test('伺服器回 JSON 的失敗：丟出 error 訊息；settle 改回傳那個 body', async () => {
  mock({ success: false, error: '有 2 場不能刪除', blocked: [{ uuid: 'A' }] }, 409)
  await assert.rejects(api.bulkSchedule({ action: 'delete', uuids: ['A'] }), (e) => {
    assert.equal(e.message, '有 2 場不能刪除')
    assert.equal(e.status, 409)
    assert.deepEqual(api.serverBody(e).blocked, [{ uuid: 'A' }])
    return true
  })
  const body = await api.settle(api.bulkSchedule({ action: 'delete', uuids: ['A'] }))
  assert.equal(body.success, false)
  assert.equal(body.error, '有 2 場不能刪除')
})

test('沒有 error 欄位時用頁面給的 fallbackError', async () => {
  mock({ success: false }, 500)
  await assert.rejects(api.transferPlayer({}, { fallbackError: '轉隊失敗' }), (e) => e.message === '轉隊失敗')
})

test('連線失敗、回應不是 JSON：serverBody 為 null，settle 照樣丟出', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('x') } })
  await assert.rejects(api.settle(api.getLiveSync()), (e) => api.serverBody(e) === null && /502/.test(e.message))
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(api.settle(api.getIngestSummary()), (e) => api.serverBody(e) === null && e.status === 0)
})
