import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import bcrypt from 'bcryptjs'

// #353：bcrypt 改在資料庫（pgcrypto）算，Worker 不跑 bcryptjs；資料庫函式不存在或失敗時退回 bcryptjs，結果相同。
// 用假的 fetch 當資料庫（PostgREST 的 /rest/v1/rpc/<函式>）。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const MISSING = () => json({ code: 'PGRST202', message: 'Could not find the function public.password_verify' }, 404)
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

async function withRpc(handlers, fn) {
  const realFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    const m = String(url).match(/\/rest\/v1\/rpc\/([a-z_]+)/)
    const body = init?.body ? JSON.parse(init.body) : null
    calls.push({ fn: m?.[1], body })
    const h = m && handlers[m[1]]
    return h ? h(body) : MISSING()
  }
  const origErr = console.error
  console.error = () => {}
  try {
    const mod = await import('../src/lib/server/passwordHash.js')
    return await fn(mod, calls)
  } finally {
    globalThis.fetch = realFetch
    console.error = origErr
  }
}

test('比對交給資料庫：帶密碼與雜湊呼叫 password_verify，用資料庫的結果', async () => {
  await withRpc({ password_verify: (b) => json(b.p_password === 'right') }, async ({ verifyPassword }, calls) => {
    const h = '$2b$10$KIRy5qf5CHz9Ilonl0wS0uaTMcoews5e28K4z4dA5YmgKG/b4nZaC'
    assert.equal(await verifyPassword('right', h), true)
    assert.equal(await verifyPassword('wrong', h), false)
    assert.deepEqual(calls[0], { fn: 'password_verify', body: { p_password: 'right', p_hash: h } })
  })
})

test('帳號不存在：也呼叫一次 password_verify（雜湊為 null），回 false', async () => {
  await withRpc({ password_verify: () => json(false) }, async ({ verifyPassword }, calls) => {
    assert.equal(await verifyPassword('anything', null), false)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].body.p_hash, null)
  })
})

test('新密碼交給資料庫雜湊：回傳 password_hash 的結果', async () => {
  const fromDb = await bcrypt.hash('pw', 4)
  await withRpc({ password_hash: () => json(fromDb) }, async ({ hashPassword }, calls) => {
    assert.equal(await hashPassword('pw'), fromDb)
    assert.deepEqual(calls[0], { fn: 'password_hash', body: { p_password: 'pw' } })
  })
})

test('資料庫函式還不存在（migration 尚未執行）：退回 bcryptjs，結果正確', async () => {
  await withRpc({}, async ({ verifyPassword, hashPassword }) => {
    const legacy = await bcrypt.hash('secret123', 4)
    assert.equal(await verifyPassword('secret123', legacy), true)
    assert.equal(await verifyPassword('secret124', legacy), false)
    assert.equal(await verifyPassword('x', null), false)
    const h = await hashPassword('new-pass')
    assert.match(h, /^\$2[aby]\$10\$/)
    assert.equal(await bcrypt.compare('new-pass', h), true)
  })
})

test('資料庫暫時失敗（500）或回傳格式不對：退回 bcryptjs，不會把正確密碼當成錯誤', async () => {
  const down = () => json({ code: '57014', message: 'statement timeout' }, 500)
  await withRpc({ password_verify: down, password_hash: () => json('not-a-hash') }, async ({ verifyPassword, hashPassword }) => {
    const legacy = await bcrypt.hash('ok-pass', 4)
    assert.equal(await verifyPassword('ok-pass', legacy), true)
    assert.equal(await verifyPassword('bad', 'plaintext-not-a-hash'), false)
    assert.equal(await bcrypt.compare('p', await hashPassword('p')), true)
  })
})

test('所有路由與改密碼流程都不再直接呼叫 bcryptjs', () => {
  for (const f of ['src/app/api/login/route.js', 'src/app/api/register/route.js', 'src/app/api/reset-password/route.js',
    'src/app/api/user/profile/route.js', 'src/lib/server/password.js']) {
    assert.doesNotMatch(read(f), /from ['"]bcryptjs['"]/, f)
  }
})

test('migration：只開放給 service_role、比對前把 $2b$／$2y$ 換成 $2a$、雜湊無效時仍算一次假雜湊', () => {
  const sql = read('supabase/migrations/20270154_password_bcrypt_in_db.sql')
  for (const fn of ['password_hash(text)', 'password_verify(text, text)']) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), fn)
    assert.ok(sql.includes(`grant execute on function public.${fn} to service_role;`), fn)
  }
  assert.match(sql, /gen_salt\('bf', 10\)/)
  assert.match(sql, /h := '\$2a\$' \|\| substr\(h, 5\)/)
  assert.match(sql, /perform crypt\(coalesce\(p_password, ''\), dummy\);\s*return false;/)
  assert.match(sql, /set search_path = public, extensions, pg_temp/)
})
