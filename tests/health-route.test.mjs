import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://isolated.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'isolated-fixture-key'

const realFetch = globalThis.fetch
let dbStatus = 200
let cronStatus = 200
let legacyView = false
let jobs = []
let cronCalls = 0
globalThis.fetch = async (input) => {
  const url = new URL(String(input))
  assert.equal(url.origin, 'https://isolated.test')
  const table = url.pathname.split('/').at(-1)
  if (table === 'system_settings') return new Response(dbStatus === 200 ? '[{"key":"x"}]' : '{"message":"db error"}', { status: dbStatus, headers: { 'content-type': 'application/json' } })
  if (table === 'cron_health') {
    cronCalls++
    if (legacyView && url.searchParams.get('select')?.includes('business_last_ok')) {
      return new Response('{"message":"column cron_health.business_last_ok does not exist"}', { status: 400, headers: { 'content-type': 'application/json' } })
    }
    return new Response(cronStatus === 200 ? JSON.stringify(jobs) : '{"message":"view missing"}', { status: cronStatus, headers: { 'content-type': 'application/json' } })
  }
  throw new Error(`Unexpected fixture table: ${table}`)
}
after(() => { globalThis.fetch = realFetch })

const { GET } = await import('../src/app/api/health/route.js')

test('健康端點公開最後成功時間，SQL 業務失敗使 cron 降級但不使網站回 503', async () => {
  dbStatus = 200; cronStatus = 200
  legacyView = false
  jobs = [
    { jobname: 'cpbl-live-tick', active: true, last_status: 'succeeded', last_success_at: '2027-01-01T00:00:00Z', business_last_ok: null },
    { jobname: 'matchup-rollover', active: true, last_status: 'succeeded', last_success_at: '2026-12-31T00:00:00Z', business_last_ok: false },
  ]
  const response = await GET()
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.cron, 'degraded')
  assert.equal(body.critical_crons.find((j) => j.jobname === 'matchup-rollover').status, 'failing')
  assert.equal(body.critical_crons.find((j) => j.jobname === 'cpbl-live-tick').last_success_at, '2027-01-01T00:00:00Z')
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal(JSON.stringify(body).includes('business_last_error'), false)
})

test('排程 view 不可讀時回 unknown，不把資料庫細節公開', async () => {
  dbStatus = 200; cronStatus = 404; legacyView = false
  const response = await GET()
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.cron, 'unknown')
  assert.deepEqual(body.critical_crons, [])
})

test('資料庫檢查失敗仍回 503 且不查排程', async () => {
  dbStatus = 500; cronStatus = 200; legacyView = false
  cronCalls = 0
  const response = await GET()
  const body = await response.json()
  assert.equal(response.status, 503)
  assert.equal(body.db, 'error')
  assert.deepEqual(body.critical_crons, [])
  assert.equal(cronCalls, 0)
})

test('資料庫尚未套用新 view 欄位時沿用舊欄位，不讓健康端點降為 unknown', async () => {
  dbStatus = 200; cronStatus = 200; legacyView = true
  jobs = [{ jobname: 'cpbl-live-tick', active: true, last_status: 'succeeded', last_success_at: '2027-01-01T00:00:00Z' }]
  const response = await GET()
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.cron, 'ok')
  assert.equal(body.critical_crons[0].last_success_at, '2027-01-01T00:00:00Z')
})
