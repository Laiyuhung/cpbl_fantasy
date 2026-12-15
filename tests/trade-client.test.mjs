import test from 'node:test'
import assert from 'node:assert/strict'
import { listTrades, countTrades, listPendingTrades, proposeTrade, respondTrade, vetoTrade } from '../src/lib/client/tradeClient.js'

function mock(body = { success: true }) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => body } }
  return calls
}

test('GET 類：路徑與參數', async () => {
  const calls = mock()
  await listTrades('L', 'M')
  await countTrades('L', 'M')
  await listPendingTrades('L', 'M', '2027 Season')
  assert.equal(calls[0].url, '/api/trade/list?league_id=L&manager_id=M')
  assert.equal(calls[1].url, '/api/trade/count?league_id=L&manager_id=M')
  assert.equal(calls[2].url, '/api/trade/pending?league_id=L&manager_id=M&time_window=2027+Season')
})

test('POST 類：欄位名稱對得上伺服器', async () => {
  const calls = mock()
  await proposeTrade({ leagueId: 'L', initiatorId: 'A', recipientId: 'B', initiatorPlayerIds: [1], recipientPlayerIds: [2] })
  await respondTrade('T', 'accept', 'M')
  await vetoTrade('T', 'M')
  assert.equal(calls[0].url, '/api/trade/pending')
  assert.deepEqual(JSON.parse(calls[0].init.body), { league_id: 'L', initiator_manager_id: 'A', recipient_manager_id: 'B', initiator_player_ids: [1], recipient_player_ids: [2] })
  assert.deepEqual(JSON.parse(calls[1].init.body), { trade_id: 'T', action: 'accept', manager_id: 'M' })
  assert.deepEqual(JSON.parse(calls[2].init.body), { trade_id: 'T', manager_id: 'M' })
})

test('伺服器回失敗時丟出中文錯誤', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ success: false, error: '交易已失效' }) })
  await assert.rejects(respondTrade('T', 'accept', 'M'), (e) => e.message === '交易已失效' && e.status === 400)
})
