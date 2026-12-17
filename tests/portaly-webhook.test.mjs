import test from 'node:test'
import assert from 'node:assert/strict'
import { handlePortalyWebhook } from '../supabase/functions/portaly-webhook/handler.js'

const secret = 'portaly-test-secret-at-least-32-characters-long'
const payment = {
  event: 'order.paid',
  data: { id: 'order-1', productId: 'quota', amount: 100, customerData: { email: 'buyer@example.test', name: 'Buyer' } },
}

function request({ token, header, body = payment } = {}) {
  const url = new URL('https://example.test/functions/v1/portaly-webhook')
  if (token !== undefined) url.searchParams.set('token', token)
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(header === undefined ? {} : { 'x-portaly-webhook-secret': header }) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

test('Secret 未設定、未提供或錯誤時，拒絕請求且不寫付款', async () => {
  const writes = []
  const insertPayment = async (row) => writes.push(row)
  assert.equal((await handlePortalyWebhook(request(), { secret: undefined, insertPayment })).status, 503)
  assert.equal((await handlePortalyWebhook(request({ body: '{' }), { secret, insertPayment })).status, 401)
  assert.equal((await handlePortalyWebhook(request(), { secret, insertPayment })).status, 401)
  assert.equal((await handlePortalyWebhook(request({ token: 'wrong' }), { secret, insertPayment })).status, 401)
  assert.equal((await handlePortalyWebhook(request({ token: secret, header: 'wrong' }), { secret, insertPayment })).status, 401)
  assert.deepEqual(writes, [])
})

test('正確的標頭或 URL token 才能寫入付款', async () => {
  const writes = []
  const insertPayment = async (row) => { writes.push(row) }
  assert.equal((await handlePortalyWebhook(request({ header: secret }), { secret, insertPayment })).status, 200)
  assert.equal((await handlePortalyWebhook(request({ token: secret }), { secret, insertPayment })).status, 200)
  assert.equal(writes.length, 2)
  assert.deepEqual(writes[0], {
    order_id: 'order-1', buyer_email: 'buyer@example.test', buyer_name: 'Buyer',
    product_id: 'quota', total_amount: 100, status: 'PAID',
  })
})

test('通過驗證後，無效 JSON 和缺少付款資料不會寫入', async () => {
  const writes = []
  const insertPayment = async (row) => { writes.push(row) }
  assert.equal((await handlePortalyWebhook(request({ token: secret, body: '{' }), { secret, insertPayment })).status, 400)
  assert.equal((await handlePortalyWebhook(request({ token: secret, body: { event: 'paid' } }), { secret, insertPayment })).status, 400)
  assert.equal((await handlePortalyWebhook(request({ token: secret, body: { event: 'other' } }), { secret, insertPayment })).status, 200)
  assert.deepEqual(writes, [])
})
