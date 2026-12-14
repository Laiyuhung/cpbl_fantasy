import test from 'node:test'
import assert from 'node:assert/strict'
const { getSessionSecret, signUserId } = await import('../src/lib/shared/session.js')
const { inviteCodeFor } = await import('../src/lib/server/inviteCode.js')

const KEYS = ['NODE_ENV', 'SESSION_SECRET', 'SUPABASE_SERVICE_ROLE_KEY']
async function withEnv(env, fn) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  for (const k of KEYS) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k] }
  try { return await fn() } finally { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } }
}
const LONG = 's'.repeat(40)

test('正式環境：有足夠長的 SESSION_SECRET 就用它', async () => {
  await withEnv({ NODE_ENV: 'production', SESSION_SECRET: LONG, SUPABASE_SERVICE_ROLE_KEY: 'service' }, () => assert.equal(getSessionSecret(), LONG))
})
test('正式環境：沒設、太短、空字串都直接報錯，不退回 service role key', async () => {
  for (const s of [undefined, '', 'short', 'x'.repeat(31)]) {
    await withEnv({ NODE_ENV: 'production', SESSION_SECRET: s, SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-value-that-is-long-enough' }, async () => {
      assert.throws(() => getSessionSecret(), /SESSION_SECRET/, String(s))
      await assert.rejects(signUserId('u1', 'v'), /SESSION_SECRET/)
      assert.throws(() => inviteCodeFor('L1', '2027-01-01'), /SESSION_SECRET/)
    })
  }
})
test('本機開發／測試：沒設 SESSION_SECRET 可以退回 service role key；兩個都沒有就報錯', async () => {
  await withEnv({ NODE_ENV: 'development', SUPABASE_SERVICE_ROLE_KEY: 'svc' }, () => assert.equal(getSessionSecret(), 'svc'))
  await withEnv({ NODE_ENV: 'test', SESSION_SECRET: 'abc' }, () => assert.equal(getSessionSecret(), 'abc'))
  await withEnv({ NODE_ENV: 'development' }, () => assert.throws(() => getSessionSecret(), /未設定/))
})
test('邀請碼：不會用空字串當金鑰；同一天同聯盟固定，換金鑰就不同', async () => {
  await withEnv({ NODE_ENV: 'development' }, () => assert.throws(() => inviteCodeFor('L1', '2027-01-01')))
  const a = await withEnv({ NODE_ENV: 'production', SESSION_SECRET: LONG }, () => [inviteCodeFor('L1', '2027-01-01'), inviteCodeFor('L1', '2027-01-01'), inviteCodeFor('L2', '2027-01-01'), inviteCodeFor('L1', '2027-01-02')])
  assert.equal(a[0], a[1]); assert.notEqual(a[0], a[2]); assert.notEqual(a[0], a[3]); assert.match(a[0], /^[A-HJ-NP-Z2-9]{10}$/)
  const b = await withEnv({ NODE_ENV: 'production', SESSION_SECRET: 't'.repeat(40) }, () => inviteCodeFor('L1', '2027-01-01'))
  assert.notEqual(a[0], b)
})
test('同一個金鑰簽出的 session 驗得過，換金鑰就失效', async () => {
  const sig = await withEnv({ NODE_ENV: 'production', SESSION_SECRET: LONG }, () => signUserId('u1', 'v1'))
  const same = await withEnv({ NODE_ENV: 'production', SESSION_SECRET: LONG }, () => signUserId('u1', 'v1'))
  const other = await withEnv({ NODE_ENV: 'production', SESSION_SECRET: 'z'.repeat(40) }, () => signUserId('u1', 'v1'))
  assert.equal(sig, same); assert.notEqual(sig, other)
})

test('正式環境缺 SESSION_SECRET：verifySessionState 回 unavailable，不丟錯', async () => {
  const { verifySessionState, _resetSessionCaches } = await import('../src/lib/shared/session.js')
  const saved = { n: process.env.NODE_ENV, s: process.env.SESSION_SECRET, u: process.env.NEXT_PUBLIC_SUPABASE_URL, k: process.env.SUPABASE_SERVICE_ROLE_KEY }
  const origFetch = globalThis.fetch
  process.env.NODE_ENV = 'production'
  delete process.env.SESSION_SECRET
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'.repeat(40)
  globalThis.fetch = async () => ({ ok: true, json: async () => [{ password: '$2a$10$abcdefghijklmnopqrstuv' }] })
  _resetSessionCaches()
  const origErr = console.error; console.error = () => {}
  try {
    assert.equal(await verifySessionState('11111111-2222-3333-4444-555555555555', `v2.${Math.floor(Date.now() / 1000)}.${'c'.repeat(64)}`), 'unavailable')
  } finally {
    console.error = origErr; globalThis.fetch = origFetch
    process.env.NODE_ENV = saved.n; if (saved.s) process.env.SESSION_SECRET = saved.s
    process.env.NEXT_PUBLIC_SUPABASE_URL = saved.u ?? ''; process.env.SUPABASE_SERVICE_ROLE_KEY = saved.k ?? ''
  }
})
