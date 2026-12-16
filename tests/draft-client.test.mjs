import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getQueue, addToQueue, removeFromQueue, reorderQueue, getDraftRoster, pickPlayer, getDraftState, loadDraftResources, loadDraftStats,
  getDraftResetState, resetDraftTime, initDraft, getDraftTimeline,
} from '../src/lib/client/api/draft.js'

function mock(handler) {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    const r = handler(url, init) ?? { status: 200, body: { success: true } }
    return { ok: r.status < 400, status: r.status, json: async () => r.body }
  }
  return calls
}

test('願望清單與選秀：路徑、方法、欄位', async () => {
  const calls = mock(() => null)
  await getQueue('L', 'M')
  await addToQueue('L', 'M', 'P')
  await removeFromQueue('L', 'Q')
  await reorderQueue('L', [{ queue_id: 'Q', rank_order: 1 }])
  await getDraftRoster('L', 'M')
  await pickPlayer('L', 'M', 'P')
  assert.equal(calls[0].url, '/api/league/L/draft/queue?managerId=M')
  assert.deepEqual([calls[1].init.method, JSON.parse(calls[1].init.body)], ['POST', { managerId: 'M', playerId: 'P' }])
  assert.deepEqual([calls[2].init.method, JSON.parse(calls[2].init.body)], ['DELETE', { queueId: 'Q' }])
  assert.deepEqual([calls[3].init.method, JSON.parse(calls[3].init.body)], ['PUT', { items: [{ queue_id: 'Q', rank_order: 1 }] }])
  assert.equal(calls[4].url, '/api/league/L/draft/roster?manager_id=M')
  assert.deepEqual(JSON.parse(calls[5].init.body), { managerId: 'M', playerId: 'P' })
})

test('選秀被擋時丟出伺服器的中文訊息', async () => {
  mock(() => ({ status: 409, body: { success: false, error: '還沒輪到你' } }))
  await assert.rejects(pickPlayer('L', 'M', 'P'), (e) => e.status === 409 && e.message === '還沒輪到你')
})

test('getDraftState 只看 HTTP 狀態；500 會丟錯而不是把錯誤內容當狀態', async () => {
  mock(() => ({ status: 200, body: { status: 'drafting now' } }))
  assert.equal((await getDraftState('L')).status, 'drafting now')
  mock(() => ({ status: 500, body: { error: '伺服器錯誤' } }))
  await assert.rejects(getDraftState('L'), (e) => e.status === 500)
})

test('一次載入多支：其中一支失敗只有那份是 null', async () => {
  const origErr = console.error; console.error = () => {}
  try {
    mock((url) => (url.startsWith('/api/league-settings') ? { status: 500, body: { error: 'x' } } : { status: 200, body: { success: true, url } }))
    const r = await loadDraftResources('L')
    assert.equal(r.settings, null)
    assert.equal(r.players.success, true)
    assert.equal(r.league.success, true)
    const calls = mock(() => null)
    await loadDraftStats('L', '2026 Season')
    assert.equal(calls[0].url, '/api/playerStats/batting-summary?time_window=2026+Season')
    assert.equal(calls[2].url, '/api/league/L/rankings?time_window=2026+Season')
  } finally { console.error = origErr }
})

test('選秀重置、初始化、時程：路徑與參數', async () => {
  const calls = mock(() => null)
  await getDraftResetState('L')
  await resetDraftTime('L', '2027-04-01T10:00:00.000Z')
  await initDraft('L', 'M')
  await getDraftTimeline({ proposedTime: '2027-04-01T10:00:00.000Z', excludeLeagueId: 'L' })
  await getDraftTimeline({ proposedTime: null, excludeLeagueId: null })
  assert.deepEqual([calls[0].init.method, calls[0].url], ['GET', '/api/league/L/draft-reset'])
  assert.deepEqual([calls[1].init.method, calls[1].url, JSON.parse(calls[1].init.body)], ['POST', '/api/league/L/draft-reset', { newDraftTime: '2027-04-01T10:00:00.000Z' }])
  assert.deepEqual([calls[2].url, JSON.parse(calls[2].init.body)], ['/api/league/L/draft/init', { managerId: 'M' }])
  assert.equal(calls[3].url, '/api/draft-timeline?proposedTime=2027-04-01T10%3A00%3A00.000Z&excludeLeagueId=L')
  assert.equal(calls[4].url, '/api/draft-timeline')
})

test('時程讀取失敗：伺服器沒給訊息時用原本畫面上的「無法載入時間線」', async () => {
  mock(() => ({ status: 500, body: { success: false } }))
  await assert.rejects(getDraftTimeline(), (e) => e.message === '無法載入時間線' && Boolean(e.data))
})
