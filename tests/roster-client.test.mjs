import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getRoster, getRosters, moveRosterPlayer, addPlayer, dropPlayer, addDropPlayers, claimWaiver, listWatched, setWatched,
  getOwnerships, getAcquisitions, getBulkAcquisitions, getTransactions, getWeeklyIp, listWaiverClaims, cancelWaiverClaim, reorderWaiverClaims,
} from '../src/lib/client/api/roster.js'

function mock(status = 200, body = { success: true }) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: status < 400, status, json: async () => body } }
  return calls
}
const body = (c) => JSON.parse(c.init.body)

test('讀名單與關注：路徑與參數', async () => {
  const calls = mock()
  await getRoster('L', 'M', '2027-04-01')
  await getRoster('L', 'M')
  await listWatched('L', 'M')
  assert.equal(calls[0].url, '/api/league/L/roster?manager_id=M&game_date=2027-04-01')
  assert.equal(calls[1].url, '/api/league/L/roster?manager_id=M')
  assert.equal(calls[2].url, '/api/watched?league_id=L&manager_id=M')
})

test('加人／丟人／Add-Drop／Waiver／移動：方法與欄位', async () => {
  const calls = mock()
  await addPlayer('L', { playerId: 'P', managerId: 'M', position: 'BN' })
  await dropPlayer('L', { playerId: 'P', managerId: 'M' })
  await addDropPlayers('L', { managerId: 'M', addPlayerId: 'A', dropPlayerId: 'D', targetSlot: 'C' })
  await claimWaiver({ leagueId: 'L', managerId: 'M', playerId: 'P', dropPlayerId: '', offWaiver: true })
  await moveRosterPlayer('L', { managerId: 'M', playerId: 'P', currentPosition: 'BN', targetPosition: 'C', gameDate: '2027-04-01' })
  assert.deepEqual([calls[0].init.method, calls[0].url], ['POST', '/api/league/L/ownership'])
  assert.deepEqual(body(calls[0]), { player_id: 'P', manager_id: 'M', position: 'BN' })
  assert.deepEqual([calls[1].init.method, calls[1].url], ['DELETE', '/api/league/L/ownership'])
  assert.deepEqual(body(calls[1]), { player_id: 'P', manager_id: 'M' })
  assert.equal(calls[2].url, '/api/league/L/transaction/add-drop')
  assert.deepEqual(body(calls[2]), { managerId: 'M', addPlayerId: 'A', dropPlayerId: 'D', targetSlot: 'C' })
  assert.deepEqual(body(calls[3]), { league_id: 'L', manager_id: 'M', player_id: 'P', drop_player_id: null, off_waiver: true })
  assert.equal(calls[4].url, '/api/league/L/roster/move')
  assert.equal(body(calls[4]).swapWithPlayerId, null)
})

test('setWatched：true 用 POST、false 用 DELETE', async () => {
  const calls = mock()
  await setWatched('L', 'M', 'P', true)
  await setWatched('L', 'M', 'P', false)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[1].init.method, 'DELETE')
})

test('409 帶 status，呼叫端可據此重新整理', async () => {
  mock(409, { success: false, error: '球員已被加入' })
  await assert.rejects(addPlayer('L', { playerId: 'P', managerId: 'M' }), (e) => e.status === 409 && e.message === '球員已被加入')
})

test('持有、加人次數、異動、本週局數：路徑與參數', async () => {
  const calls = mock()
  await getOwnerships('L', { cache: 'no-store' })
  await getAcquisitions('L', 'M')
  await getBulkAcquisitions('L', ['A', 'B'])
  await getTransactions('L')
  await getWeeklyIp('L', { managerId: 'M', date: '2027-04-01', source: 'boxscore' })
  await getWeeklyIp('L', { managerId: 'M', date: '2027-04-01' })
  assert.equal(calls[0].url, '/api/league/L/ownership')
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[1].url, '/api/league/L/acquisitions?manager_id=M')
  assert.deepEqual([calls[2].init.method, calls[2].url, body(calls[2])], ['POST', '/api/league/L/acquisitions/bulk', { manager_ids: ['A', 'B'] }])
  assert.equal(calls[3].url, '/api/league/L/transactions')
  assert.equal(calls[4].url, '/api/league/L/weekly-ip?manager_id=M&date=2027-04-01&source=boxscore')
  assert.equal(calls[5].url, '/api/league/L/weekly-ip?manager_id=M&date=2027-04-01')
})

test('Waiver 申請管理：讀取、取消、排序', async () => {
  const calls = mock()
  await listWaiverClaims('L', 'M')
  await cancelWaiverClaim('C1', 'M')
  await reorderWaiverClaims('M', [{ id: 'C1', priority: 2 }])
  assert.equal(calls[0].url, '/api/waiver_claims/manage?league_id=L&manager_id=M')
  assert.deepEqual([calls[1].init.method, body(calls[1])], ['DELETE', { claim_id: 'C1', manager_id: 'M' }])
  assert.deepEqual([calls[2].init.method, body(calls[2])], ['PUT', { manager_id: 'M', claims_order: [{ id: 'C1', priority: 2 }] }])
})

test('Waiver 讀取失敗：伺服器沒給訊息時用原本畫面上的「載入失敗」', async () => {
  mock(500, { success: false })
  await assert.rejects(listWaiverClaims('L', 'M'), (e) => e.message === '載入失敗')
})

test('getRosters：某一位讀不到時只有那一位是 null', async () => {
  const errors = console.error
  console.error = () => {}
  try {
    globalThis.fetch = async (url) => url.includes('manager_id=B')
      ? { ok: false, status: 403, json: async () => ({ success: false, error: '無權限' }) }
      : { ok: true, status: 200, json: async () => ({ success: true, roster: [{ player_id: 1 }] }) }
    assert.deepEqual(await getRosters('L', ['A', 'B']), [[{ player_id: 1 }], null])
  } finally { console.error = errors }
})
