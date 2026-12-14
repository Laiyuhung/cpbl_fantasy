import test from 'node:test'
import assert from 'node:assert/strict'

// #236：密碼版本以使用者為單位快取；偽造簽章不會每個都打資料庫；快取滿了刪最舊的；沒快取過的查詢有每秒額度。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-for-tests-0123456789abcdef'
process.env.SESSION_SECRET = 's'.repeat(64)

const { issueSession, inspectSession, passwordVersion, _resetSessionCaches } = await import('../src/lib/shared/session.js')
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const HASH = '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234'

async function withDb(rows, fn) {
  const orig = globalThis.fetch
  _resetSessionCaches()
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    const id = /manager_id=eq\.([0-9a-f-]+)/.exec(String(url))[1]
    const row = rows(id)
    return { ok: true, status: 200, json: async () => (row ? [row] : []) }
  }
  try { return await fn(calls) } finally { globalThis.fetch = orig }
}

test('同一個使用者帶 50 種偽造簽章：只查一次資料庫，全部 invalid', async () => {
  await withDb(() => ({ password: HASH, session_epoch: 0 }), async (calls) => {
    for (let i = 0; i < 50; i++) {
      const r = await inspectSession(uuid(1), `v2.${Math.floor(Date.now() / 1000)}.${i.toString(16).padStart(64, '0')}`)
      assert.equal(r.state, 'invalid')
    }
    assert.equal(calls.length, 1)
  })
})

test('同一個使用者的正常 session 與偽造簽章共用同一份版本：正常的仍然 valid', async () => {
  await withDb(() => ({ password: HASH, session_epoch: 0 }), async (calls) => {
    await inspectSession(uuid(2), `v2.${Math.floor(Date.now() / 1000)}.${'a'.repeat(64)}`)
    const good = await issueSession(uuid(2), await passwordVersion(HASH), 0)
    assert.equal((await inspectSession(uuid(2), good)).state, 'valid')
    assert.equal(calls.length, 1)
  })
})

test('快取的版本已舊、簽章又對不上：重查一次（別的 instance 剛改過密碼時，新簽發的 session 不會被誤判）', async () => {
  let password = HASH
  await withDb(() => ({ password, session_epoch: 0 }), async (calls) => {
    const t0 = Date.now()
    const old = await issueSession(uuid(3), await passwordVersion(HASH), 0, t0)
    assert.equal((await inspectSession(uuid(3), old, { nowMs: t0 })).state, 'valid')
    password = '$2a$10$ZZZZZZZZZZZZZZZZZZZZZZABCDEFGHIJKLMNOPQRSTUVWXYZ01234'
    const fresh = await issueSession(uuid(3), await passwordVersion(password), 0, t0 + 10_000)
    assert.equal((await inspectSession(uuid(3), fresh, { nowMs: t0 + 10_000 })).state, 'valid')
    assert.equal(calls.length, 2)
  })
})

test('沒快取過的使用者查詢有每秒額度：超過的當成暫時查不到（unavailable），不是 invalid', async () => {
  await withDb(() => null, async (calls) => {
    const out = []
    for (let i = 0; i < 130; i++) out.push((await inspectSession(uuid(1000 + i), `v2.${Math.floor(Date.now() / 1000)}.${'b'.repeat(64)}`)).state)
    assert.ok(calls.length <= 100, `查了 ${calls.length} 次`)
    assert.ok(out.includes('unavailable'))
  })
})
