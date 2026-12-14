import test from 'node:test'
import assert from 'node:assert/strict'

// #205：「停用建立聯盟」開關要在伺服器端擋。用假的 fetch 當資料庫。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function withDb(tables, fn) {
  const realFetch = globalThis.fetch
  const hits = []
  globalThis.fetch = async (url) => {
    const m = String(url).match(/\/rest\/v1\/([a-z_]+)/)
    hits.push(m?.[1])
    const handler = m && tables[m[1]]
    return handler ? handler() : json([])
  }
  try {
    const { _clearAdminCache } = await import('../src/lib/server/auth.js')
    _clearAdminCache()
    const gate = await import('../src/lib/server/createLeagueGate.js')
    return await fn(gate, hits)
  } finally {
    globalThis.fetch = realFetch
  }
}
const quiet = async (fn) => {
  const orig = console.error
  console.error = () => {}
  try { return await fn() } finally { console.error = orig }
}

test('開關關閉（沒停用）：放行', async () => {
  await withDb({ system_settings: () => json([{ value_bool: false }]) }, async ({ checkCreateLeagueOpen }) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1' }), { ok: true })
  })
  await withDb({ system_settings: () => json([]) }, async ({ checkCreateLeagueOpen }) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1' }), { ok: true }, '沒有這一列＝沒停用')
  })
})

test('停用中：一般使用者 403「目前暫停建立新聯盟」', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]), admin: () => json([]) }, async ({ checkCreateLeagueOpen }) => {
    const r = await checkCreateLeagueOpen({ userId: 'u1' })
    assert.deepEqual([r.ok, r.status], [false, 403])
    assert.match(r.error, /暫停建立新聯盟/)
  })
})

test('停用中：網站管理員仍可建立', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]), admin: () => json([{ manager_id: 'u1' }]) }, async ({ checkCreateLeagueOpen }) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1' }), { ok: true })
  })
})

test('停用中：續開聯盟不受這個旗標限制（另有 renew_enabled），也不查資料庫', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]) }, async ({ checkCreateLeagueOpen }, hits) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1', renewFrom: 'L-old' }), { ok: true })
    assert.deepEqual(hits, [])
  })
})

test('讀旗標失敗：500，不放行', async () => {
  await withDb({ system_settings: () => json({ message: 'timeout' }, 500) }, async ({ checkCreateLeagueOpen }) => {
    const r = await quiet(() => checkCreateLeagueOpen({ userId: 'u1' }))
    assert.deepEqual([r.ok, r.status], [false, 500])
  })
})

test('停用中且查管理員失敗：500，不放行', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]), admin: () => json({ message: 'timeout' }, 500) }, async ({ checkCreateLeagueOpen }) => {
    const r = await quiet(() => checkCreateLeagueOpen({ userId: 'u1' }))
    assert.deepEqual([r.ok, r.status], [false, 500])
  })
})
