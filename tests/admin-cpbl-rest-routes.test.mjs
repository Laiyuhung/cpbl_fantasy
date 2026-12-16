// #321（續）：賽程、升降登錄、球員、先發、數據登錄 16 支後台 route 改成 withApi（siteAdmin）後的合約。
// 直接呼叫 route handler；資料庫用假的 PostgREST 回應（不連任何真實服務），身分用 withApi 的 _auth 替換。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'

const { NextResponse } = await import('next/server')
const { _auth } = await import('../src/lib/server/handler.js')

// 假的 PostgREST：依「方法 資料表」或「資料表」回應；不套用篩選（只驗證 route 的回應格式與錯誤處理）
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
  if (res.__error) return new Response(JSON.stringify(res.__error), { status: 400, headers: { 'content-type': 'application/json' } })
  return new Response(JSON.stringify(res), { status: method === 'POST' ? 201 : 200, headers: { 'content-type': 'application/json' } })
}
test.after(() => { globalThis.fetch = realFetch })

let who = { userId: 'admin-1', admin: true }
_auth.getSessionUserId = async () => who.userId
_auth.requireSiteAdmin = async () => {
  if (!who.userId) return { errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
  return who.admin ? { userId: who.userId } : { errorResponse: NextResponse.json({ success: false, error: '需要網站管理員權限' }, { status: 403 }) }
}

const call = async (route, method, { query = '', body } = {}) => {
  const mod = await import(`../src/app/api/${route}/route.js`)
  const init = { method, headers: { 'content-type': 'application/json' } }
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body)
  const res = await mod[method](new Request(`http://localhost/api/${route}${query ? '?' + query : ''}`, init), { params: Promise.resolve({}) })
  return { status: res.status, body: await res.json() }
}
const reset = (t = {}, w = { userId: 'admin-1', admin: true }) => { tables = t; calls = []; who = w }
const boom = { __error: { code: 'XX', message: 'boom' } }

const ROUTES = {
  'admin/cpbl-schedule': ['GET', 'POST', 'PUT', 'DELETE'],
  'admin/cpbl-schedule/bulk': ['POST'],
  'admin/cpbl-schedule/score': ['PUT'],
  'admin/cpbl-transactions': ['GET', 'POST'],
  'admin/cpbl-transactions/auto': ['GET', 'POST'],
  'admin/players': ['GET', 'POST', 'PUT', 'DELETE'],
  'admin/players/transfer': ['GET', 'POST', 'PUT', 'DELETE'],
  'admin/starting-lineup': ['GET', 'POST', 'DELETE'],
  'admin/starting-pitcher': ['GET', 'POST', 'DELETE'],
  'admin/stats-entry-log': ['GET', 'POST'],
  'admin/stats-entry/batting': ['POST'],
  'admin/stats-entry/cpbl-import': ['POST'],
  'admin/stats-entry/game-registered': ['GET'],
  'admin/stats-entry/pitching': ['POST'],
  'admin/stats-entry/scrape-credits': ['GET'],
  'admin/update-matchup-scores': ['POST'],
  // 舊網址轉接：權限跟著被轉接的那支
  'batting-insert': ['POST'],
  'pitching-insert': ['POST'],
}

test('每支 route 的每個方法：沒登入 401、不是網站管理員 403，都不會碰資料庫', async () => {
  for (const [route, methods] of Object.entries(ROUTES)) {
    for (const method of methods) {
      const body = method === 'GET' ? undefined : {}
      reset({}, { userId: null, admin: false })
      const anon = await call(route, method, { body })
      assert.equal(anon.status, 401, `${method} ${route}`)
      assert.deepEqual(anon.body, { success: false, error: '請先登入' })
      reset({}, { userId: 'u1', admin: false })
      const user = await call(route, method, { body })
      assert.equal(user.status, 403, `${method} ${route}`)
      assert.deepEqual(user.body, { success: false, error: '需要網站管理員權限' })
      assert.deepEqual(calls, [], `${method} ${route} 不應該查資料庫`)
    }
  }
})

test('/api/batting-insert、/api/pitching-insert 仍然只是轉接（同一個 handler）', async () => {
  const [a, b, c, d] = await Promise.all([
    import('../src/app/api/batting-insert/route.js'), import('../src/app/api/admin/stats-entry/batting/route.js'),
    import('../src/app/api/pitching-insert/route.js'), import('../src/app/api/admin/stats-entry/pitching/route.js'),
  ])
  assert.equal(a.POST, b.POST)
  assert.equal(c.POST, d.POST)
})

test('賽程：查詢格式、參數錯誤 400、找不到 404、批次被擋 409 附 blocked、資料庫錯誤 500 附原始訊息', async () => {
  const game = { uuid: 'g1', date: '2026-04-10', game_no: 1, away: '統一獅', home: '中信兄弟', away_team_score: 1, home_team_score: 0, major_game: true, stage: 'regular_season' }
  reset({ cpbl_schedule: [game] })
  assert.deepEqual(await call('admin/cpbl-schedule', 'GET', { query: 'date=2026-04-10' }), { status: 200, body: { success: true, data: [game] } })
  reset({ cpbl_schedule: [{ uuid: 'a', game_no: 1 }, { uuid: 'b', game_no: 3 }] })
  assert.deepEqual((await call('admin/cpbl-schedule', 'GET', { query: 'next_no=1&year=2026' })).body, { success: true, next_no: 2, used: [1, 3] })
  reset()
  assert.deepEqual(await call('admin/cpbl-schedule', 'GET', { query: 'next_no=1&year=x' }), { status: 400, body: { success: false, error: '年度不正確' } })
  assert.deepEqual(await call('admin/cpbl-schedule', 'GET', { query: 'from=2026/1/1&to=2026-01-02' }), { status: 400, body: { success: false, error: '日期格式不正確' } })
  assert.deepEqual(await call('admin/cpbl-schedule', 'POST', { body: { schedules: [] } }), { status: 400, body: { success: false, error: '沒有要新增的賽事' } })
  assert.deepEqual((await call('admin/cpbl-schedule', 'POST', { body: { schedules: [{ date: '2026-04-10', time: '18:35', away: '統一獅', home: '統一獅', game_no: 1 }] } })).body.error, '第 1 筆：主隊與客隊不能是同一隊')
  reset({ cpbl_schedule: [] })
  assert.deepEqual(await call('admin/cpbl-schedule', 'PUT', { body: { uuid: 'zz', updates: {} } }), { status: 404, body: { success: false, error: '找不到這場賽事' } })
  assert.deepEqual(await call('admin/cpbl-schedule', 'DELETE'), { status: 400, body: { success: false, error: '缺少賽事 uuid' } })
  reset({ cpbl_schedule: [game], stats_entry_log: [] })
  assert.deepEqual(await call('admin/cpbl-schedule', 'DELETE', { query: 'uuid=g1' }), { status: 409, body: { success: false, error: '這場賽事已經有比分，不能刪除' } })
  const blocked = await call('admin/cpbl-schedule/bulk', 'POST', { body: { action: 'delete', uuids: ['g1'] } })
  assert.equal(blocked.status, 409)
  assert.deepEqual(blocked.body, { success: false, error: '有 1 場不能刪除，整批都沒有刪除。請取消選取這些賽事再試一次', blocked: ['2026-04-10 #1（統一獅 @ 中信兄弟）：已經有比分'] })
  reset({ cpbl_schedule: boom })
  assert.deepEqual(await call('admin/cpbl-schedule', 'GET', { query: 'date=2026-04-10' }), { status: 500, body: { success: false, error: '伺服器發生錯誤，請稍後再試（boom）' } })
  assert.deepEqual(await call('admin/cpbl-schedule/bulk', 'POST', { body: { action: 'delete', uuids: ['g1'] } }), { status: 500, body: { success: false, error: '伺服器發生錯誤' } })
  reset({ cpbl_schedule: [] })
  assert.deepEqual(await call('admin/cpbl-schedule/score', 'PUT', { body: { uuid: 'g1' } }), { status: 400, body: { success: false, error: '沒有提供比分' } })
  assert.deepEqual(await call('admin/cpbl-schedule/score', 'PUT', { body: { uuid: 'g1', away_team_score: 2 } }), { status: 404, body: { success: false, error: '找不到這場比賽' } })
})

test('升降登錄：GET 附球員資料；POST 沒有效資料 400 附 warnings；寫入函式回 ok:false 用它的狀態碼', async () => {
  reset({
    real_life_transactions: [{ id: 1, player_id: 'p1', transaction_date: '2026-04-10', transaction_type: 'PROMOTION' }],
    player_list: [{ player_id: 'p1', name: '王小明', team: '統一獅' }],
    real_life_player_status: [{ player_id: 'p1', status: 'MAJOR', updated_at: 't' }],
  })
  const list = await call('admin/cpbl-transactions', 'GET', { query: 'date=2026-04-10' })
  assert.deepEqual(list.body, { success: true, date: '2026-04-10', count: 1, records: [{ id: 1, player_id: 'p1', transaction_date: '2026-04-10', transaction_type: 'PROMOTION', player_name: '王小明', player_team: '統一獅', current_status: 'MAJOR', status_updated_at: 't' }] })
  assert.deepEqual((await call('admin/cpbl-transactions', 'GET')).body, { success: false, error: '缺少必要欄位 (date)' })
  reset({ player_list: [] })
  const none = await call('admin/cpbl-transactions', 'POST', { body: { text: '某人\t統一獅\t升一軍', date: '2026-04-10' } })
  assert.equal(none.status, 400)
  assert.deepEqual(none.body, { success: false, error: '沒有有效資料可新增', warnings: ['第 1 行找不到球員「某人」'] })
  reset({ player_list: [{ player_id: 'p1' }], replace_real_life_transactions: { ok: false, status: 409, error: '有人同時在寫' } })
  assert.deepEqual(await call('admin/cpbl-transactions', 'POST', { body: { text: '王小明\t統一獅\t升一軍', date: '2026-04-10' } }), { status: 409, body: { success: false, error: '有人同時在寫' } })
  reset({ player_list: [{ player_id: 'p1' }], replace_real_life_transactions: { ok: true, inserted: 1, skipped: 0 } })
  assert.deepEqual((await call('admin/cpbl-transactions', 'POST', { body: { text: '王小明\t統一獅\t升一軍', date: '2026-04-10' } })).body, { success: true, inserted: 1, skipped: 0, dates: ['2026-04-10'], warnings: [], batchMode: false })
  reset()
  assert.deepEqual(await call('admin/cpbl-transactions/auto', 'POST', { body: 'not json' }), { status: 400, body: { success: false, error: '不支援的動作' } })
  assert.deepEqual(await call('admin/cpbl-transactions/auto', 'POST', { body: { enabled: true } }), { status: 200, body: { success: true, enabled: true } })
  reset({ system_settings: boom })
  assert.deepEqual(await call('admin/cpbl-transactions/auto', 'POST', { body: { enabled: true } }), { status: 500, body: { success: false, error: '處理失敗（boom）' } })
})

test('球員：新增 201、改球隊被擋（附 code）、刪除找不到 404、轉隊 body 不是 JSON 仍回「格式不正確」', async () => {
  reset({ player_list: [{ player_id: 'p1', name: '新人' }], league_statuses: [] })
  const created = await call('admin/players', 'POST', { body: { name: '新人', batter_or_pitcher: 'batter' } })
  assert.equal(created.status, 201)
  assert.deepEqual(created.body, { success: true, player: { player_id: 'p1', name: '新人' } })
  assert.deepEqual(await call('admin/players', 'POST', { body: { name: '新人' } }), { status: 400, body: { success: false, error: '請提供球員姓名與類型' } })
  reset({ player_list: [{ team: '統一獅' }] })
  const team = await call('admin/players', 'PUT', { body: { player_id: 'p1', team: '味全龍' } })
  assert.equal(team.status, 400)
  assert.equal(team.body.code, 'TEAM_CHANGE_NOT_ALLOWED')
  reset({ delete_player_cascade: { __error: { code: 'P0002', message: 'player not found' } } })
  assert.deepEqual(await call('admin/players', 'DELETE', { query: 'player_id=p9' }), { status: 404, body: { success: false, error: '找不到這位球員（可能已經被刪除）' } })
  reset({ player_delete_impact: [{ table: 'batting_stats', count: 3 }] })
  assert.deepEqual((await call('admin/players', 'DELETE', { query: 'player_id=p1&preview=1' })).body, { success: true, impact: [{ table: 'batting_stats', count: 3 }] })
  reset()
  assert.deepEqual(await call('admin/players/transfer', 'POST', { body: 'not json' }), { status: 400, body: { success: false, error: '格式不正確' } })
  assert.deepEqual(await call('admin/players/transfer', 'POST', { body: { player_id: 'p1', new_team: 'X', effective_date: '2026-04-01' } }), { status: 400, body: { success: false, error: '請選擇新球隊' } })
  reset({ record_player_transfer: { __error: { code: 'P0001', message: '已經是這隊了' } } })
  assert.deepEqual(await call('admin/players/transfer', 'POST', { body: { player_id: 'p1', new_team: '味全龍', effective_date: '2026-04-01' } }), { status: 400, body: { success: false, error: '已經是這隊了' } })
  reset({ player_team_history: [{ id: 1, team: '統一獅', start_date: '2020-01-01', end_date: null }] })
  const hist = await call('admin/players/transfer', 'GET', { query: 'player_id=p1' })
  assert.equal(hist.body.success, true)
  assert.deepEqual(hist.body.history.map((h) => h.status), ['current'])
  assert.equal(hist.body.can_cancel, false)
})

test('先發打序／投手：缺參數 400、寫入函式回 ok:false 用它的狀態碼', async () => {
  reset()
  assert.deepEqual(await call('admin/starting-lineup', 'GET'), { status: 400, body: { success: false, error: '缺少日期' } })
  assert.deepEqual(await call('admin/starting-lineup', 'POST', { body: { date: '2026-04-10', team: '統一獅', game_no: 'x', lineup: [] } }), { status: 400, body: { success: false, error: '場次格式不正確' } })
  reset({ replace_starting_lineup: { ok: false, status: 409, error: '衝突' } })
  assert.deepEqual(await call('admin/starting-lineup', 'POST', { body: { date: '2026-04-10', team: '統一獅', lineup: [] } }), { status: 409, body: { success: false, error: '衝突' } })
  reset({ starting_pitcher: [{ id: 1, team: '統一獅' }] })
  assert.deepEqual(await call('admin/starting-pitcher', 'GET', { query: 'date=2026-04-10' }), { status: 200, body: { success: true, data: [{ id: 1, team: '統一獅' }] } })
  assert.deepEqual(await call('admin/starting-pitcher', 'POST', { body: { date: '2026/04/10', pitchers: [] } }), { status: 400, body: { success: false, error: '日期格式必須是 YYYY-MM-DD' } })
  reset({ replace_starting_pitchers: { ok: false } })
  assert.deepEqual(await call('admin/starting-pitcher', 'POST', { body: { date: '2026-04-10', pitchers: [{ team: '統一獅', player_id: 'p1' }] } }), { status: 500, body: { success: false, error: '儲存失敗' } })
  assert.deepEqual(calls, ['POST replace_starting_pitchers'])
})

test('數據登錄：重複登錄 409、表名白名單、舊狀態寫入 410、官網帶入未啟用 503、額度、對戰結算', async () => {
  reset({ batting_stats: [{ id: 1 }] })
  assert.deepEqual(await call('admin/stats-entry/batting', 'POST', { body: { records: [{ game_uuid: 'g1', team: '統一獅' }] } }), { status: 409, body: { success: false, error: '這場比賽這一隊的打擊數據已經登錄過了' } })
  assert.deepEqual(await call('admin/stats-entry/pitching', 'POST', { body: { table: 'users', records: [] } }), { status: 400, body: { success: false, error: '無效的資料表名稱' } })
  assert.deepEqual(await call('batting-insert', 'POST', { body: { text: 'x' } }), { status: 400, body: { success: false, error: '請求格式錯誤，請使用 records 陣列' } })
  assert.deepEqual(await call('admin/stats-entry-log', 'POST'), { status: 410, body: { success: false, error: '登錄狀態改由數據本身推算，請直接登錄數據（帶 game_uuid、team）' } })
  reset({ cpbl_schedule: [] })
  assert.deepEqual(await call('admin/stats-entry-log', 'GET', { query: 'date=2026-04-10' }), { status: 200, body: { success: true, data: [] } })
  assert.deepEqual(await call('admin/stats-entry/game-registered', 'GET', { query: 'date=2026-04-10&away=a&home=b' }), { status: 400, body: { success: false, error: '缺少必要參數' } })

  const savedVia = process.env.CPBL_FETCH_VIA
  delete process.env.CPBL_FETCH_VIA
  reset({ cpbl_schedule: [{ uuid: 'g1', date: '2026-04-10', game_no: 1, away: '統一獅', home: '中信兄弟', is_postponed: false }], cpbl_game_boxscores: [] })
  const imp = await call('admin/stats-entry/cpbl-import', 'POST', { body: { game_uuid: 'g1' } })
  assert.equal(imp.status, 503)
  assert.match(imp.body.error, /尚未啟用 Scrape\.do/)
  if (savedVia !== undefined) process.env.CPBL_FETCH_VIA = savedVia
  assert.deepEqual(await call('admin/stats-entry/cpbl-import', 'POST', { body: 'not json' }), { status: 400, body: { success: false, error: '請先選擇比賽' } })

  const savedToken = process.env.SCRAPE_DO_TOKEN
  delete process.env.SCRAPE_DO_TOKEN
  assert.deepEqual(await call('admin/stats-entry/scrape-credits', 'GET'), { status: 200, body: { success: true, configured: false } })
  if (savedToken !== undefined) process.env.SCRAPE_DO_TOKEN = savedToken

  reset({ run_matchup_refresh: { ok: true, seconds: 2 } })
  const ums = await call('admin/update-matchup-scores', 'POST')
  assert.equal(ums.body.success, true)
  assert.equal(ums.body.message, '對戰比分與排名已更新')
  assert.equal(ums.body.seconds, 2)
  reset({ run_matchup_refresh: { ok: false, errors: { standings: 'x' } } })
  assert.deepEqual(await call('admin/update-matchup-scores', 'POST'), { status: 500, body: { success: false, error: '部分步驟失敗：standings' } })
})

test('Scrape.do 額度：帳號資訊端點失敗回 502（service 直接呼叫，注入 fetch）', async () => {
  const { getScrapeCredits } = await import('../src/lib/server/domains/adminCpbl/service.js')
  const ok = await getScrapeCredits({ token: 't', fetchImpl: async () => new Response(JSON.stringify({ IsActive: false, RemainingMonthlyRequest: 5, MaxMonthlyRequest: 10 })) })
  assert.deepEqual(ok, { configured: true, active: false, remaining: 5, max: 10 })
  await assert.rejects(getScrapeCredits({ token: 't', fetchImpl: async () => new Response('x', { status: 503 }) }), (e) => e.status === 502 && e.message === 'Scrape.do 回應 503')
  await assert.rejects(getScrapeCredits({ token: 't', fetchImpl: async () => { throw new TypeError('fetch failed') } }), (e) => e.status === 502 && e.message === '連線發生問題，請稍後再試（fetch failed）')
})

test('adminCpbl 的 index.js 不再直接匯出引擎函式（過渡匯出已移除）', async () => {
  const idx = await import('../src/lib/server/domains/adminCpbl/index.js')
  for (const name of ['usingScrapeDo', 'buildTeamText', 'normalizeTeam', 'mapAction', 'parseDate', 'buildTransStatus', 'setTransAutoEnabled', 'runTransTick']) assert.equal(name in idx, false, name)
})

test('ESLint：這批 route 不能直接用 supabaseAdmin 或伸手拿 adminCpbl 內部檔案', async () => {
  const eslint = new ESLint()
  const files = [...Object.keys(ROUTES)].map((r) => `src/app/api/${r}/route.js`)
  for (const filePath of files) {
    for (const [code, n] of [["import db from '@/lib/server/supabaseAdmin'", 1], ["import { mapAction } from '@/lib/server/domains/adminCpbl/cpblTransSync'", 1], ["import { querySchedule } from '@/lib/server/domains/adminCpbl'", 0]]) {
      const [r] = await eslint.lintText(code, { filePath })
      assert.equal(r.messages.filter((m) => m.ruleId === 'architecture/domain-imports').length, n, `${filePath}: ${code}`)
    }
  }
})
