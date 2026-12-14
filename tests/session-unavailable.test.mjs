import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-for-tests-0123456789abcdef'
process.env.SESSION_SECRET = 's'.repeat(64)

const { verifySessionState, _resetSessionCaches, signUserId } = await import('../src/lib/shared/session.js')
const ID = '11111111-2222-3333-4444-555555555555'

test('資料庫逾時且沒有舊結果：unavailable，不是 invalid', async () => {
  _resetSessionCaches()
  const orig = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('timeout') }
  try {
    assert.equal(await verifySessionState(ID, 'a'.repeat(64)), 'unavailable')
  } finally { globalThis.fetch = orig }
})

test('資料庫回「沒有這個帳號」：invalid', async () => {
  _resetSessionCaches()
  const orig = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => [] })
  try {
    assert.equal(await verifySessionState(ID, 'a'.repeat(64)), 'invalid')
  } finally { globalThis.fetch = orig }
})

test('資料庫 5xx：unavailable', async () => {
  _resetSessionCaches()
  const orig = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  try {
    assert.equal(await verifySessionState(ID, 'b'.repeat(64)), 'unavailable')
  } finally { globalThis.fetch = orig }
})
