import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-for-tests-0123456789abcdef'
process.env.SESSION_SECRET = 's'.repeat(64)

const { verifySessionState, _resetSessionCaches, signUserId } = await import('../src/lib/shared/session.js')
const ID = '11111111-2222-3333-4444-555555555555'
// 格式正確的 v2 cookie 值（簽章內容不重要：這些測試在驗簽章之前就因資料庫狀態得到結果）
const V2 = (c) => `v2.${Math.floor(Date.now() / 1000)}.${c.repeat(64)}`

test('資料庫逾時且沒有舊結果：unavailable，不是 invalid', async () => {
  _resetSessionCaches()
  const orig = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('timeout') }
  try {
    assert.equal(await verifySessionState(ID, V2('a')), 'unavailable')
  } finally { globalThis.fetch = orig }
})

test('資料庫回「沒有這個帳號」：invalid', async () => {
  _resetSessionCaches()
  const orig = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => [] })
  try {
    assert.equal(await verifySessionState(ID, V2('a')), 'invalid')
  } finally { globalThis.fetch = orig }
})

test('資料庫 5xx：unavailable', async () => {
  _resetSessionCaches()
  const orig = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  try {
    assert.equal(await verifySessionState(ID, V2('b')), 'unavailable')
  } finally { globalThis.fetch = orig }
})
