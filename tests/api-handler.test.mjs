import test from 'node:test'
import assert from 'node:assert/strict'
import { withApi, ApiError } from '../src/lib/server/handler.js'

const call = async (h) => { const res = await withApi(h)(new Request('http://x/'), {}); return { status: res.status, body: await res.json() } }

test('成功：回傳物件 → { success: true, ...data }', async () => {
  const r = await call(async () => ({ count: 3 }))
  assert.equal(r.status, 200); assert.deepEqual(r.body, { success: true, count: 3 })
})
test('ApiError → 對應狀態碼與中文訊息', async () => {
  const r = await call(async () => { throw new ApiError(403, '只有發起人可以取消') })
  assert.equal(r.status, 403); assert.deepEqual(r.body, { success: false, error: '只有發起人可以取消' })
})
test('未預期錯誤 → 500，不洩漏原始訊息', async () => {
  const r = await call(async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:5432') })
  assert.equal(r.status, 500); assert.equal(r.body.success, false)
  assert.ok(!/ECONNREFUSED|10\.0\.0\.1/.test(r.body.error)); assert.match(r.body.error, /[㐀-鿿]/)
})
test('回傳 Response 原樣送出', async () => {
  const res = await withApi(async () => new Response('x', { status: 401 }))(new Request('http://x/'), {})
  assert.equal(res.status, 401)
})
