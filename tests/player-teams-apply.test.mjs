import test, { after } from 'node:test'
import assert from 'node:assert/strict'

// 轉隊保險（apply_due_player_transfers）：每個台灣日期每個執行個體只成功呼叫一次；失敗 30 秒後才重試；invalidate 後重新呼叫
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
let rpcCalls = 0, failNext = false
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  if (String(url).includes('/rpc/apply_due_player_transfers')) {
    rpcCalls++
    return failNext ? new Response(JSON.stringify({ message: 'nope' }), { status: 400, headers: { 'content-type': 'application/json' } }) : new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
}
const pt = await import('../src/lib/server/playerTeams.js?apply')

test('同一天連續呼叫多次，只打一次 RPC', async () => {
  for (let i = 0; i < 5; i++) await pt.applyDueTransfers()
  assert.equal(rpcCalls, 1)
})
test('invalidateTeamHistory 之後會重新呼叫一次', async () => {
  pt.invalidateTeamHistory(); await pt.applyDueTransfers(); await pt.applyDueTransfers()
  assert.equal(rpcCalls, 2)
})
test('失敗：不丟錯、30 秒內不重試，也不算成功', async () => {
  pt.invalidateTeamHistory(); failNext = true
  const err = console.error; console.error = () => {}
  try { await pt.applyDueTransfers(); await pt.applyDueTransfers() } finally { console.error = err }
  assert.equal(rpcCalls, 3)
  failNext = false
})
test('隔天（台灣日期變了）會再呼叫', async () => {
  pt.invalidateTeamHistory(); await pt.applyDueTransfers(); const before = rpcCalls
  const RealDate = Date; const shift = 24 * 3600 * 1000
  globalThis.Date = class extends RealDate { constructor(...a) { a.length ? super(...a) : super(RealDate.now() + shift) } static now() { return RealDate.now() + shift } }
  try { await pt.applyDueTransfers() } finally { globalThis.Date = RealDate }
  assert.equal(rpcCalls, before + 1)
})
after(() => { globalThis.fetch = realFetch })
