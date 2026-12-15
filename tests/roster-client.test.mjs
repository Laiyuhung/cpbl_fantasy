import test from 'node:test'
import assert from 'node:assert/strict'
import { getRoster, moveRosterPlayer, addPlayer, dropPlayer, addDropPlayers, claimWaiver, listWatched, setWatched } from '../src/lib/client/rosterClient.js'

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
