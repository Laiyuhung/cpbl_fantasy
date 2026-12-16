import test from 'node:test'
import assert from 'node:assert/strict'
import { mapJoinRpcResult } from '../src/lib/server/domains/membership/join.js'

test('join_league 回傳 ok → { ok: true }', () => {
  assert.deepEqual(mapJoinRpcResult({ ok: true }, null), { ok: true })
})

test('join_league 回傳失敗 → 帶中文訊息與狀態碼（名額已滿、找不到聯盟…）', () => {
  assert.deepEqual(mapJoinRpcResult({ ok: false, error: '聯盟名額已滿', status: 400 }, null), { error: '聯盟名額已滿', status: 400 })
  assert.deepEqual(mapJoinRpcResult({ ok: false, error: '找不到這個聯盟', status: 404 }, null), { error: '找不到這個聯盟', status: 404 })
})

test('資料庫錯誤或沒有回傳 → 500「加入聯盟失敗」', () => {
  const r = mapJoinRpcResult(null, { message: 'boom' })
  assert.equal(r.status, 500)
  assert.equal(r.error, '加入聯盟失敗')
  assert.equal('details' in r, false, '不把資料庫原始訊息回給前端')
  assert.equal(mapJoinRpcResult(null, null).status, 500)
  assert.equal(mapJoinRpcResult('x', null).status, 500)
})

test('狀態碼缺少時當作 500；訊息缺少時用預設', () => {
  assert.deepEqual(mapJoinRpcResult({ ok: false }, null), { error: '加入聯盟失敗', status: 500 })
})

// ---- checkSeatFor：不行時丟 ApiError（#246） ----
import { checkSeatFor } from '../src/lib/server/domains/membership/join.js'
import { ApiError } from '../src/lib/server/handler.js'

test('checkSeatFor：有空位不丟、滿了丟 400、被邀請預留丟 400', () => {
  const j = (n, reserved = []) => ({ settings: { max_teams: 4 }, memberIds: Array.from({ length: n }, (_, i) => `m${i}`), reservedIds: reserved })
  assert.doesNotThrow(() => checkSeatFor(j(3), 'x'))
  assert.throws(() => checkSeatFor(j(4), 'x'), (e) => e instanceof ApiError && e.status === 400 && e.message === '聯盟名額已滿')
  assert.throws(() => checkSeatFor(j(3, ['a']), 'x'), (e) => e instanceof ApiError && e.status === 400 && /預留（1 位/.test(e.message))
  assert.doesNotThrow(() => checkSeatFor(j(3, ['x']), 'x')) // 預留的是他自己
})
