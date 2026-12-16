// #321：adminCpbl 領域（官網 box、即時同步、玩家端讀官網數據、排程入口）遷移後的 route 合約。
// 直接呼叫 route handler；資料庫用假的 PostgREST 回應（不連任何真實服務），身分用 withApi 的 _auth 替換。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
process.env.CPBL_INGEST_SECRET = 'cron-secret'

const { NextResponse } = await import('next/server')
const { _auth } = await import('../src/lib/server/handler.js')

let tables = {}
let calls = []
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  assert.equal(url.origin, 'https://db.test', '測試不能連到真實服務')
  const table = url.pathname.split('/').at(-1)
  const method = init.method || 'GET'
  calls.push(`${method} ${table}`)
  const res = tables[`${method} ${table}`] ?? tables[table] ?? []
  if (res.__error) return new Response(JSON.stringify(res.__error), { status: 500, headers: { 'content-type': 'application/json' } })
  return new Response(JSON.stringify(res), { status: method === 'POST' ? 201 : 200, headers: { 'content-type': 'application/json' } })
}
test.after(() => { globalThis.fetch = realFetch })

let who = { userId: 'admin-1', admin: true }
_auth.getSessionUserId = async () => who.userId
_auth.requireSiteAdmin = async () => (who.admin ? { userId: who.userId } : { errorResponse: NextResponse.json({ success: false, error: '需要網站管理員權限' }, { status: 403 }) })

const call = async (route, method, { query = '', body, headers } = {}) => {
  const mod = await import(`../src/app/api/${route}/route.js`)
  const init = { method, headers: { 'content-type': 'application/json', ...(headers || {}) } }
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body)
  const res = await mod[method](new Request(`http://localhost/api/${route}${query ? '?' + query : ''}`, init), { params: Promise.resolve({}) })
  return { status: res.status, body: await res.json(), headers: res.headers }
}
const reset = (t = {}, w = { userId: 'admin-1', admin: true }) => { tables = t; calls = []; who = w }

test('後台 route 都改成 siteAdmin：不是網站管理員時 403，不會碰資料庫', async () => {
  for (const [route, method] of [['admin/cpbl-box-games', 'GET'], ['admin/cpbl-box-games/ingest', 'GET'], ['admin/cpbl-box-games/ingest', 'POST'], ['admin/cpbl-live', 'GET'], ['admin/cpbl-live', 'PUT'], ['admin/cpbl-live', 'POST']]) {
    reset({}, { userId: 'u1', admin: false })
    const r = await call(route, method, { body: method === 'GET' ? undefined : {} })
    assert.equal(r.status, 403, `${method} ${route}`)
    assert.deepEqual(calls, [])
  }
})

test('/api/cpbl/*：維持「登入」等級（沒登入 401），參數驗證與 404 pending 不變', async () => {
  reset({}, { userId: null, admin: false })
  for (const route of ['cpbl/live', 'cpbl/game-stats', 'cpbl/box-cadence']) {
    const r = await call(route, 'GET')
    assert.equal(r.status, 401, route)
    assert.deepEqual(r.body, { success: false, error: '請先登入' })
  }
  reset({}, { userId: 'u1', admin: false })
  assert.deepEqual((await call('cpbl/live', 'GET', { query: 'year=2026&kindCode=AB&gameSno=1' })).body, { success: false, error: 'kindCode 格式不正確' })
  const miss = await call('cpbl/live', 'GET', { query: 'year=2026&kindCode=a&gameSno=5' })
  assert.equal(miss.status, 404)
  assert.deepEqual(miss.body, { success: false, error: '這場比賽還沒有數據（比賽開打後會每 5 分鐘更新一次）', pending: true })
  reset({ cpbl_game_boxscores: [{ data: { statusText: '比賽結束' }, finished: true, fetched_at: '2026-04-10T13:00:00Z' }] }, { userId: 'u1', admin: false })
  const hit = await call('cpbl/live', 'GET', { query: 'year=2026&gameSno=5' })
  assert.deepEqual(hit.body, { success: true, statusText: '比賽結束', stored: { finished: true, fetchedAt: '2026-04-10T13:00:00Z' } })
  const cad = await call('cpbl/box-cadence', 'GET')
  assert.equal(cad.headers.get('cache-control'), 'no-store')
  assert.equal(cad.body.phase, 'off')
})

test('手動抓取 POST：失敗時仍回 { outcome, message }（不是 error 欄位）', async () => {
  reset({ cpbl_schedule: { __error: { code: 'XX', message: 'boom' } } })
  const r = await call('admin/cpbl-box-games/ingest', 'POST', { body: { season: 2026, kindCode: 'A', gameNo: 1 } })
  assert.equal(r.status, 500)
  assert.deepEqual(r.body, { success: false, outcome: 'error', message: '手動抓取失敗（boom）' })
  reset()
  const bad = await call('admin/cpbl-box-games/ingest', 'POST', { body: 'not json' })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.outcome, 'bad_request')
})

test('即時同步 PUT／POST：驗證錯誤 400、未知操作 400、解除斷路器成功', async () => {
  reset()
  assert.deepEqual((await call('admin/cpbl-live', 'PUT', { body: [1] })).body, { success: false, error: '請求內容格式不正確' })
  assert.deepEqual((await call('admin/cpbl-live', 'PUT', { body: { foo: 1 } })).body, { success: false, error: '沒有要更新的設定' })
  assert.deepEqual((await call('admin/cpbl-live', 'POST', { body: { action: 'zzz' } })).body, { success: false, error: '不認得的操作' })
  const clear = await call('admin/cpbl-live', 'POST', { body: { action: 'clear_block' } })
  assert.deepEqual(clear.body, { success: true })
  assert.deepEqual(calls, ['PATCH cpbl_scrape_state'])
})

test('排程入口經由 adminCpbl 的 index.js：密鑰檢查與回應格式不變', async () => {
  reset()
  const denied = await call('cron/cpbl-ingest', 'GET')
  assert.equal(denied.status, 401)
  const dry = await call('cron/cpbl-ingest', 'GET', { query: 'mode=trans&dry=1', headers: { authorization: 'Bearer cron-secret' } })
  assert.deepEqual(dry.body, { success: true, status: 'dry', message: '升降登錄 dry-run：不打官網、不登錄', kind: 'trans' })
  const live = await call('cron/cpbl-ingest', 'GET', { query: 'mode=live', headers: { authorization: 'Bearer cron-secret' } })
  assert.equal(live.body.status, 'disabled')
  assert.equal(live.body.success, true)
})

test('ESLint：已遷移的 adminCpbl route 不能直接用 supabaseAdmin 或伸手拿領域內部檔案', async () => {
  const eslint = new ESLint()
  for (const filePath of ['src/app/api/admin/cpbl-live/route.js', 'src/app/api/cpbl/live/route.js', 'src/app/api/cron/cpbl-ingest/route.js']) {
    for (const [code, n] of [["import db from '@/lib/server/supabaseAdmin'", 1], ["import { runLiveTick } from '@/lib/server/domains/adminCpbl/cpblLiveSync'", 1], ["import { getLiveSyncStatus } from '@/lib/server/domains/adminCpbl'", 0]]) {
      const [r] = await eslint.lintText(code, { filePath })
      assert.equal(r.messages.filter((m) => m.ruleId === 'architecture/domain-imports').length, n, `${filePath}: ${code}`)
    }
  }
})
