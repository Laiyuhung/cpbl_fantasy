import test from 'node:test'
import assert from 'node:assert/strict'

// #205：「停用建立聯盟」開關要在伺服器端擋。用假的 fetch 當資料庫。
// #507 之後建立／續開還要過日期截止（最晚可選開始計分日的前 5 天起停止）：這個檔案只測開關，所以資料庫給一個「還開放」的賽季，
// today 一律明確傳入（不能用真實日期，否則過了截止日這些測試就會變成被日期擋下）。日期截止本身的測試在 create-cutoff-gate.test.mjs。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// 2027 賽季：對戰週從 2027-03-27 起，前 4 週的第一天是可選的開始計分日 → 最晚可選日 2027-04-17、截止日 2027-04-12
const SEASON_ROWS = Array.from({ length: 24 }, (_, i) => ({
  season: 2027, week_id: i + 1, label: '2027', kind: 'matchup',
  week_start: new Date(Date.UTC(2027, 2, 27) + i * 7 * 86400000).toISOString().slice(0, 10),
}))
const OPEN_DAY = '2027-03-01'

async function withDb(tables, fn) {
  tables = { schedule_week: () => json(SEASON_ROWS), ...tables }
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
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1', today: OPEN_DAY }), { ok: true })
  })
  await withDb({ system_settings: () => json([]) }, async ({ checkCreateLeagueOpen }) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1', today: OPEN_DAY }), { ok: true }, '沒有這一列＝沒停用')
  })
})

test('停用中：一般使用者 403「目前暫停建立新聯盟」', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]), admin: () => json([]) }, async ({ checkCreateLeagueOpen }) => {
    const r = await checkCreateLeagueOpen({ userId: 'u1', today: OPEN_DAY })
    assert.deepEqual([r.ok, r.status], [false, 403])
    assert.match(r.error, /暫停建立新聯盟/)
  })
})

test('停用中：網站管理員仍可建立', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]), admin: () => json([{ manager_id: 'u1' }]) }, async ({ checkCreateLeagueOpen }) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1', today: OPEN_DAY }), { ok: true })
  })
})

test('停用中：續開聯盟不受這個旗標限制（另有 renew_enabled）；只查賽季日期（日期截止），不查開關與管理員', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]) }, async ({ checkCreateLeagueOpen }, hits) => {
    assert.deepEqual(await checkCreateLeagueOpen({ userId: 'u1', renewFrom: 'L-old', today: OPEN_DAY }), { ok: true })
    assert.deepEqual(hits, ['schedule_week'], '續開不讀 system_settings 的建立開關，只讀賽季日期')
  })
})

test('讀旗標失敗：500，不放行', async () => {
  await withDb({ system_settings: () => json({ message: 'timeout' }, 500) }, async ({ checkCreateLeagueOpen }) => {
    const r = await quiet(() => checkCreateLeagueOpen({ userId: 'u1', today: OPEN_DAY }))
    assert.deepEqual([r.ok, r.status], [false, 500])
  })
})

test('停用中且查管理員失敗：500，不放行', async () => {
  await withDb({ system_settings: () => json([{ value_bool: true }]), admin: () => json({ message: 'timeout' }, 500) }, async ({ checkCreateLeagueOpen }) => {
    const r = await quiet(() => checkCreateLeagueOpen({ userId: 'u1', today: OPEN_DAY }))
    assert.deepEqual([r.ok, r.status], [false, 500])
  })
})
