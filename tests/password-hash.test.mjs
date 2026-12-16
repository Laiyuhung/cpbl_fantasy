import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import bcrypt from 'bcryptjs'

// #353：密碼雜湊改用 Web Crypto PBKDF2；舊的 bcrypt 雜湊照樣驗得過，登入成功時自動換新格式，而且不讓其他裝置登出。
const { hashPassword, verifyPassword, needsRehash, rehashIfNeeded, verifyDummy, PBKDF2_ITERATIONS } =
  await import('../src/lib/server/passwordHash.js')
const { passwordVersion } = await import('../src/lib/shared/session.js')

test('新格式：雜湊後驗得過，錯的密碼驗不過，每次 salt 不同', async () => {
  const h1 = await hashPassword('correct horse')
  const h2 = await hashPassword('correct horse')
  assert.match(h1, new RegExp(`^pbkdf2-sha256\\$${PBKDF2_ITERATIONS}\\$`))
  assert.notEqual(h1, h2)
  assert.equal(await verifyPassword('correct horse', h1), true)
  assert.equal(await verifyPassword('correct horsf', h1), false)
  assert.equal(await verifyPassword('', h1), false)
  assert.equal(needsRehash(h1), false)
})

test('舊的 bcrypt 雜湊仍可驗證，而且標記為需要換新', async () => {
  const legacy = await bcrypt.hash('secret123', 4)
  assert.equal(await verifyPassword('secret123', legacy), true)
  assert.equal(await verifyPassword('secret124', legacy), false)
  assert.equal(needsRehash(legacy), true)
})

test('格式錯誤、空值、迭代次數太大：一律 false，不丟錯', async () => {
  for (const bad of [null, undefined, '', 'plaintext', 'pbkdf2-sha256$abc$x$y', 'pbkdf2-sha256$999999$AAAA$AAAA', '$2b$10$short']) {
    assert.equal(await verifyPassword('x', bad), false, String(bad))
  }
})

test('雜湊裡記著迭代次數：次數不同的舊雜湊照樣驗得過，但會標記為需要換新', async () => {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('pw-older'), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 }, key, 256))
  const b64 = (u) => btoa(String.fromCharCode(...u))
  const older = `pbkdf2-sha256$1000$${b64(salt)}$${b64(bits)}`
  assert.equal(await verifyPassword('pw-older', older), true)
  assert.equal(needsRehash(older), true)
})

test('從 bcrypt 換新時保留密碼版本：session 版本不變；使用者自己改密碼則版本改變', async () => {
  const legacy = await bcrypt.hash('keep-me', 4)
  let written
  const changed = await rehashIfNeeded('keep-me', legacy, async (oldHash, next) => { written = { oldHash, next }; return { error: null } })
  assert.equal(changed, true)
  assert.equal(written.oldHash, legacy, '條件式更新要帶舊雜湊')
  assert.match(written.next, /\$v=[0-9a-f]{16}$/)
  assert.equal(await verifyPassword('keep-me', written.next), true)
  assert.equal(await passwordVersion(written.next), await passwordVersion(legacy))
  assert.equal(needsRehash(written.next), false)

  const fresh = await hashPassword('keep-me')
  assert.notEqual(await passwordVersion(fresh), await passwordVersion(legacy))
})

test('已是新格式就不重寫；寫入失敗只回 false，不丟錯', async () => {
  const fresh = await hashPassword('pw')
  let calls = 0
  assert.equal(await rehashIfNeeded('pw', fresh, async () => { calls++ }), false)
  assert.equal(calls, 0)
  const legacy = await bcrypt.hash('pw', 4)
  assert.equal(await rehashIfNeeded('pw', legacy, async () => ({ error: { message: 'db down' } })), false)
  assert.equal(await rehashIfNeeded('pw', legacy, async () => { throw new Error('boom') }), false)
})

test('帳號不存在時的假比對回 false', async () => {
  assert.equal(await verifyDummy('anything'), false)
})

test('所有路由與改密碼流程都不再直接呼叫 bcryptjs', () => {
  const files = ['src/app/api/login/route.js', 'src/app/api/register/route.js', 'src/app/api/reset-password/route.js',
    'src/app/api/user/profile/route.js', 'src/lib/server/password.js']
  for (const f of files) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /from ['"]bcryptjs['"]/, f)
  }
  const login = fs.readFileSync(new URL('../src/app/api/login/route.js', import.meta.url), 'utf8')
  assert.ok(login.indexOf('rehashIfNeeded(') > login.indexOf('verifyPassword('), '登入要在密碼驗證成功後才換新格式')
  assert.ok(login.indexOf('rehashIfNeeded(') < login.indexOf('passwordVersion(data.password)'))
})
