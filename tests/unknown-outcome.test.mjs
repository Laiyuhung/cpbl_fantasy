// #382：結果未知（逾時／斷線／5xx）時，前端先重新讀取伺服器狀態，再用「同一個 request id」重送一次；4xx 不重送。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiClientError } from '../src/lib/client/apiFetch.js'
import { newRequestId, isUnknownOutcome, runWithRecovery } from '../src/lib/client/unknownOutcome.js'

test('newRequestId：UUID v4 格式，每次不同', () => {
  const a = newRequestId(); const b = newRequestId()
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(a, b)
})

test('isUnknownOutcome：連不上／逾時（status 0）與 5xx 算結果未知；4xx、使用者自己取消不算', () => {
  assert.equal(isUnknownOutcome(new ApiClientError('逾時', { status: 0 })), true)
  assert.equal(isUnknownOutcome(new ApiClientError('壞了', { status: 500 })), true)
  assert.equal(isUnknownOutcome(new ApiClientError('Cloudflare', { status: 524 })), true)
  assert.equal(isUnknownOutcome(new ApiClientError('已被別人加走', { status: 409 })), false)
  assert.equal(isUnknownOutcome(new ApiClientError('不合法', { status: 400 })), false)
  assert.equal(isUnknownOutcome(Object.assign(new Error('x'), { name: 'AbortError' })), false)
  assert.equal(isUnknownOutcome(new TypeError('Failed to fetch')), true)
})

test('runWithRecovery：第一次成功就直接回傳，不重新讀取、不重送', async () => {
  const log = []
  const r = await runWithRecovery(async () => { log.push('call'); return { success: true } }, { refresh: async () => { log.push('refresh') } })
  assert.deepEqual(r, { success: true }); assert.deepEqual(log, ['call'])
})

test('runWithRecovery：結果未知 → 先 refresh，再用同一個 request id 重送一次', async () => {
  const log = []; const ids = []
  const requestId = newRequestId()
  let n = 0
  const r = await runWithRecovery(async () => { ids.push(requestId); log.push('call'); if (++n === 1) throw new ApiClientError('逾時', { status: 0 }); return { success: true, replayed: true } }, { refresh: async () => { log.push('refresh') } })
  assert.deepEqual(log, ['call', 'refresh', 'call'], '順序必須是：送出 → 重新讀取狀態 → 重送')
  assert.equal(new Set(ids).size, 1, '重送要用同一個 request id')
  assert.equal(r.replayed, true)
})

test('runWithRecovery：業務錯誤（4xx）不重送、不 refresh，原樣丟出', async () => {
  const log = []
  await assert.rejects(() => runWithRecovery(async () => { log.push('call'); throw new ApiClientError('已被別人加走', { status: 409 }) }, { refresh: async () => { log.push('refresh') } }), /已被別人加走/)
  assert.deepEqual(log, ['call'])
})

test('runWithRecovery：重送後還是結果未知 → 丟出（讓畫面顯示「結果不確定」），最多重送一次', async () => {
  let n = 0
  await assert.rejects(() => runWithRecovery(async () => { n++; throw new ApiClientError('逾時', { status: 0 }) }, { refresh: async () => {} }), (e) => isUnknownOutcome(e))
  assert.equal(n, 2)
})

test('runWithRecovery：重新讀取狀態失敗也不影響重送', async () => {
  let n = 0
  const r = await runWithRecovery(async () => { if (++n === 1) throw new ApiClientError('逾時', { status: 0 }); return { success: true } }, { refresh: async () => { throw new Error('讀取失敗') } })
  assert.equal(r.success, true); assert.equal(n, 2)
})
