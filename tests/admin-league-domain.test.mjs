import test, { beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { installFakePostgrest } from './helpers/fake-postgrest.mjs'

register('./relative-resolver.mjs', import.meta.url) // 領域裡的 './repo' 這類沒有副檔名的相對路徑

// #322 adminLeague 領域：直接呼叫 route（withApi）與領域函式，資料庫用假的 PostgREST，驗證回應與遷移前相同。
const db = installFakePostgrest()
const { _auth } = await import('../src/lib/server/handler.js')
const svc = await import('../src/lib/server/domains/adminLeague/service.js')
const transferRoute = await import('../src/app/api/admin/leagues/[leagueId]/transfer-manager/route.js')
const leaguesRoute = await import('../src/app/api/admin/leagues/route.js')
const finalRoute = await import('../src/app/api/admin/leagues/[leagueId]/final-standings/route.js')
const testFlagRoute = await import('../src/app/api/admin/leagues/[leagueId]/test-flag/route.js')
const transactionsRoute = await import('../src/app/api/admin/leagues/[leagueId]/transactions/route.js')
const managersRoute = await import('../src/app/api/admin/managers/route.js')

const L = '11111111-1111-4111-8111-111111111111'
const COMM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CO2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const MEM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const NEW = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const INV = '99999999-9999-4999-8999-999999999999'
const REQ = '88888888-8888-4888-8888-888888888888'

const realAuth = { ..._auth }
const asLeagueRole = (role, userId = COMM) => { _auth.requireLeagueRole = async () => ({ userId, role }) }
const asSiteAdmin = (userId = COMM) => { _auth.requireSiteAdmin = async () => ({ userId }) }
const ctx = (params = { leagueId: L }) => ({ params: Promise.resolve(params) })
const req = (path, init) => new Request(`http://localhost${path}`, init)
const post = (path, body, method = 'POST') => req(path, { method, headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
async function call(handler, request, context = ctx()) {
  const res = await handler(request, context)
  return { status: res.status, body: await res.json() }
}
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn() } finally { console.error = e } }

function seed() {
  db.tables = {
    league_members: [
      { league_id: L, manager_id: COMM, role: 'Commissioner', nickname: 'Boss', managers: { name: 'Boss Name' } },
      { league_id: L, manager_id: CO, role: 'Co-Commissioner', nickname: 'Co', managers: { name: 'Co Name' } },
      { league_id: L, manager_id: CO2, role: 'Co-Commissioner', nickname: 'Co2', managers: { name: 'Co2 Name' } },
      { league_id: L, manager_id: MEM, role: 'member', nickname: 'Mem', managers: { name: 'Mem Name' } },
    ],
    managers: [{ manager_id: NEW, name: 'Newbie' }, { manager_id: COMM, name: 'Boss Name' }, { manager_id: CO, name: 'Co Name' }],
    league_settings: [{ league_id: L, league_name: 'L1', created_at: '2026-01-01' }],
    // #175：新玩家預設有一筆待處理的邀請（同意紀錄），各情境再自行改
    league_invites: [{ id: INV, league_id: L, manager_id: NEW, invited_by: COMM, status: 'pending' }],
    league_join_requests: [],
    admin: [],
  }
  db.calls = []
  db.rpc.transfer_league_manager = () => ({ ok: true, updated_tables: [{ table: 'league_members', affectedRows: 1 }] })
}
beforeEach(() => { Object.assign(_auth, realAuth); seed() })
after(() => { Object.assign(_auth, realAuth); db.restore() })

// ───────────── 存取等級 ─────────────
test('transfer-manager：沒登入 401、不是聯盟管理員 403（requireLeagueRole 的回應原樣送出），handler 不會碰資料庫', async () => {
  const { NextResponse } = await import('next/server')
  _auth.requireLeagueRole = async () => ({ errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) })
  assert.deepEqual(await call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager?old_manager_id=${MEM}&new_manager_id=${NEW}`)), { status: 401, body: { success: false, error: '請先登入' } })
  _auth.requireLeagueRole = async () => ({ errorResponse: NextResponse.json({ success: false, error: '只有聯盟的管理員或共同管理員可以執行這個操作' }, { status: 403 }) })
  assert.equal((await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: MEM, new_manager_id: NEW }))).status, 403)
  assert.equal(db.calls.length, 0)
})

test('站台管理員類 route：沒通過 requireSiteAdmin 時回它的 403', async () => {
  const { NextResponse } = await import('next/server')
  _auth.requireSiteAdmin = async () => ({ errorResponse: NextResponse.json({ success: false, error: '沒有權限執行這個操作' }, { status: 403 }) })
  for (const h of [leaguesRoute.GET, managersRoute.GET, transactionsRoute.GET]) {
    assert.deepEqual(await call(h, req('/api/admin/x')), { status: 403, body: { success: false, error: '沒有權限執行這個操作' } })
  }
  assert.equal(db.calls.length, 0)
})

// ───────────── 移轉隊伍 ─────────────
test('transfer-manager GET：預覽回兩邊的名稱（和遷移前相同的欄位）', async () => {
  asLeagueRole('Commissioner')
  const r = await call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager?old_manager_id=${MEM}&new_manager_id=${NEW}`))
  assert.deepEqual(r, { status: 200, body: { success: true, league_id: L, old_manager_id: MEM, new_manager_id: NEW, old_manager_name: 'Mem Name', old_member_role: 'member', new_manager_name: 'Newbie', consent: 'invite' } })
})

test('transfer-manager GET：缺參數 400、同一人 400、原玩家不是成員 404、管理員不能被移轉 403、新玩家不存在 404、已是成員 409', async () => {
  asLeagueRole('Commissioner')
  const g = (q) => call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager?${q}`))
  assert.deepEqual(await g(`old_manager_id=${MEM}`), { status: 400, body: { success: false, error: '缺少 leagueId、old_manager_id 或 new_manager_id' } })
  assert.deepEqual(await g(`old_manager_id=${MEM}&new_manager_id=${MEM}`), { status: 400, body: { success: false, error: '原玩家與新玩家不能是同一人' } })
  assert.deepEqual(await g(`old_manager_id=${NEW}&new_manager_id=${MEM}`), { status: 404, body: { success: false, error: '原玩家不是這個聯盟的成員' } })
  assert.deepEqual(await g(`old_manager_id=${COMM}&new_manager_id=${NEW}`), { status: 403, body: { success: false, error: '管理員不能被移轉' } })
  db.tables.league_invites.push({ id: 'i2', league_id: L, manager_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', status: 'pending' })
  assert.deepEqual(await g(`old_manager_id=${MEM}&new_manager_id=ffffffff-ffff-4fff-8fff-ffffffffffff`), { status: 404, body: { success: false, error: '找不到新玩家' } })
  assert.deepEqual(await g(`old_manager_id=${MEM}&new_manager_id=${CO}`), { status: 409, body: { success: false, error: '新玩家已經是這個聯盟的成員' } })
})

test('副管理員不能把另一位副管理員的隊伍轉走（預覽與正式轉移都擋，#267）；管理員可以', async () => {
  asLeagueRole('Co-Commissioner', CO)
  const msg = { status: 403, body: { success: false, error: '只有聯盟管理員可以移轉副管理員的隊伍' } }
  assert.deepEqual(await call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager?old_manager_id=${CO2}&new_manager_id=${NEW}`)), msg)
  assert.deepEqual(await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: CO2, new_manager_id: NEW })), msg)
  assert.ok(!db.calls.some((c) => c.rpc), '被擋下時不呼叫資料庫函式')
  asLeagueRole('Commissioner')
  assert.equal((await call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager?old_manager_id=${CO2}&new_manager_id=${NEW}`))).status, 200)
})

test('transfer-manager POST：寫入交給 membership 領域的 transfer_league_manager（單一交易），回應欄位不變', async () => {
  asLeagueRole('Commissioner')
  const r = await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_player_id: MEM, new_player_id: NEW })) // 舊別名照樣接受
  assert.deepEqual(r, { status: 200, body: { success: true, message: '玩家移轉完成', league_id: L, old_manager_id: MEM, new_manager_id: NEW, updated_tables: [{ table: 'league_members', affectedRows: 1 }], consent: 'invite' } })
  const rpc = db.calls.find((c) => c.rpc)
  assert.deepEqual(rpc.body, { p_league_id: L, p_old_manager_id: MEM, p_new_manager_id: NEW })
  // 寫入只有：資料庫函式（成員與各表）＋把用到的邀請標成已接受（都在 membership 領域）
  assert.deepEqual(db.calls.filter((c) => c.table && c.method !== 'GET').map((c) => c.table), ['league_invites'])
})

test('transfer-manager POST：資料庫函式回 ok:false → 用它的 status、error、conflictedTables 回應；格式錯誤 400', async () => {
  asLeagueRole('Commissioner')
  db.rpc.transfer_league_manager = () => ({ ok: false, status: 409, error: '新玩家在這個聯盟的部分資料表已經有資料，無法移轉', conflictedTables: ['transactions'] })
  assert.deepEqual(await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: MEM, new_manager_id: NEW })),
    { status: 409, body: { success: false, error: '新玩家在這個聯盟的部分資料表已經有資料，無法移轉', conflictedTables: ['transactions'] } })
  db.rpc.transfer_league_manager = () => ({ ok: false })
  assert.deepEqual(await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: MEM, new_manager_id: NEW })), { status: 500, body: { success: false, error: '移轉失敗' } })
  assert.deepEqual(await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: 'x', new_manager_id: NEW })), { status: 400, body: { success: false, error: '玩家代碼格式不正確' } })
  assert.deepEqual(await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: NEW, new_manager_id: MEM })), { status: 404, body: { success: false, error: '原玩家不是這個聯盟的成員' } })
})

test('transfer-manager POST：資料庫連線錯誤 → 500 中文訊息（附原始訊息，給管理員除錯）', async () => {
  asLeagueRole('Commissioner')
  db.fail['rpc:transfer_league_manager'] = { message: 'boom' }
  const r = await quiet(() => call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: MEM, new_manager_id: NEW })))
  assert.deepEqual(r, { status: 500, body: { success: false, error: '移轉失敗（boom）' } })
})

// ───────────── 聯盟列表與狀態 ─────────────
test('leagues PATCH：缺欄位 400、無效狀態 400、找不到聯盟 404、成功回 { league_id, status }', async () => {
  asSiteAdmin()
  const p = (body) => call(leaguesRoute.PATCH, post('/api/admin/leagues', body, 'PATCH'))
  assert.deepEqual(await p({ leagueId: L }), { status: 400, body: { success: false, error: '缺少 leagueId 或狀態' } })
  assert.deepEqual(await p({ leagueId: L, status: 'whatever' }), { status: 400, body: { success: false, error: '無效的狀態值' } })
  assert.deepEqual(await p({ leagueId: NEW, status: 'finished' }), { status: 404, body: { success: false, error: '找不到這個聯盟' } })
  assert.deepEqual(await p({ leagueId: ` ${L} `, status: 'in season' }), { status: 200, body: { success: true, league_id: L, status: 'in season' } })
  assert.deepEqual(db.tables.league_statuses, [{ league_id: L, status: 'in season' }])
  db.fail.league_statuses = { message: 'x' }
  assert.deepEqual(await p({ leagueId: L, status: 'finished' }), { status: 500, body: { success: false, error: '更新狀態失敗' } })
})

test('leagues GET：人數、邀請中（已是成員的不算）、管理員、測試聯盟、鎖定；讀聯盟失敗 500', async () => {
  asSiteAdmin()
  db.tables.league_invites = [{ league_id: L, manager_id: NEW, status: 'pending' }, { league_id: L, manager_id: MEM, status: 'pending' }]
  db.tables.test_league = [{ league_id: L }]
  db.tables.league_statuses = [{ league_id: L, status: 'pre-draft' }]
  const r = await call(leaguesRoute.GET, req('/api/admin/leagues'))
  assert.equal(r.status, 200)
  const [lg] = r.body.leagues
  assert.equal(lg.current_members, 4)
  assert.equal(lg.pending_invites, 1)
  assert.equal(lg.commissioner, 'Boss')
  assert.equal(lg.is_test, true)
  assert.equal(lg.is_finalized, false)
  assert.equal(lg.status, 'pre-draft')
  assert.equal(lg.current_week, null)
  db.fail.league_settings = { message: 'x' }
  assert.deepEqual(await call(leaguesRoute.GET, req('/api/admin/leagues')), { status: 500, body: { success: false, error: '讀取聯盟列表失敗' } })
})

test('currentWeekOf：開季前 0、季中對應週、季後最後一週', () => {
  const s = [{ week_number: 1, week_start: '2026-03-02', week_end: '2026-03-08' }, { week_number: 2, week_start: '2026-03-09', week_end: '2026-03-15' }]
  assert.equal(svc.currentWeekOf(s, new Date('2026-02-01T00:00:00Z')), 0)
  assert.equal(svc.currentWeekOf(s, new Date('2026-03-10T04:00:00Z')), 2)
  assert.equal(svc.currentWeekOf(s, new Date('2026-05-01T00:00:00Z')), 2)
  assert.equal(svc.currentWeekOf([], new Date()), null)
})

test('test-flag：編號格式錯 400、缺 is_test 400、找不到 404、標記與取消', async () => {
  asSiteAdmin()
  const p = (body, leagueId = L) => call(testFlagRoute.POST, post(`/api/admin/leagues/${leagueId}/test-flag`, body), ctx({ leagueId }))
  assert.deepEqual(await p({ is_test: true }, 'nope'), { status: 400, body: { success: false, error: '聯盟編號格式不正確' } })
  assert.deepEqual(await p('not json'), { status: 400, body: { success: false, error: '缺少 is_test' } })
  assert.deepEqual(await p({ is_test: true }, NEW), { status: 404, body: { success: false, error: '找不到這個聯盟' } })
  assert.deepEqual(await p({ is_test: true }), { status: 200, body: { success: true, is_test: true } })
  assert.deepEqual(db.tables.test_league, [{ league_id: L }])
  assert.deepEqual(await p({ is_test: false }), { status: 200, body: { success: true, is_test: false } })
  assert.deepEqual(db.tables.test_league, [])
})

// ───────────── 最終排名（寫入在 standings 領域）─────────────
test('final-standings：驗證 400、整份取代（先刪再寫）、GET 讀回', async () => {
  asLeagueRole('Co-Commissioner', CO)
  const p = (body) => call(finalRoute.POST, post(`/api/admin/leagues/${L}/final-standings`, body))
  assert.deepEqual(await p({ standings: [] }), { status: 400, body: { success: false, error: '請提供排名陣列' } })
  assert.deepEqual(await p({ standings: [{ manager_id: MEM, rank: '1' }] }), { status: 400, body: { success: false, error: '每筆排名都必須有 manager_id 與名次' } })
  db.tables.league_final_standings = [{ league_id: L, manager_id: CO, rank: 9 }]
  const ok = await p({ standings: [{ manager_id: MEM, rank: 1, extra: 'ignored' }] })
  assert.deepEqual(ok, { status: 200, body: { success: true, finalStandings: [{ league_id: L, manager_id: MEM, rank: 1 }], message: '最終排名已更新' } })
  assert.deepEqual(db.tables.league_final_standings, [{ league_id: L, manager_id: MEM, rank: 1 }])
  assert.deepEqual(await call(finalRoute.GET, req(`/api/admin/leagues/${L}/final-standings`)), { status: 200, body: { success: true, standings: [{ league_id: L, manager_id: MEM, rank: 1 }] } })
  db.fail.league_final_standings = { message: 'x' }
  assert.deepEqual(await quiet(() => call(finalRoute.GET, req(`/api/admin/leagues/${L}/final-standings`))), { status: 500, body: { success: false, error: '讀取最終排名失敗' } })
  db.fail.league_final_standings = { message: 'x' }
  assert.deepEqual(await quiet(() => p({ standings: [{ manager_id: MEM, rank: 1 }] })), { status: 500, body: { success: false, error: '清除舊的最終排名失敗' } })
})

// ───────────── 異動、玩家 ─────────────
test('transactions：資料庫錯誤時和遷移前一樣回固定訊息「伺服器發生錯誤」（不依錯誤碼換說明）', async () => {
  asSiteAdmin()
  db.fail.waiver_claims = { message: 'canceling statement due to statement timeout', code: '57014' }
  assert.deepEqual(await quiet(() => call(transactionsRoute.GET, req(`/api/admin/leagues/${L}/transactions`))), { status: 500, body: { success: false, error: '伺服器發生錯誤' } })
})

test('managers：遮蔽信箱、驗證信摘要', async () => {
  asSiteAdmin()
  db.tables.managers = [
    { manager_id: COMM, name: 'A', email_address: 'abcdef@x.com', email_verified: true, verification_email_sent_count: 3 },
    { manager_id: MEM, name: null, email_address: 'ab@x.com', email_verified: false, verification_token: 't', verification_token_expires: '2000-01-01T00:00:00Z' },
  ]
  const r = await call(managersRoute.GET, req('/api/admin/managers'))
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.summary, { total: 2, verified: 1, unverified: 1, mustChangePassword: 0, hasToken: 1, tokenActive: 0, tokenExpired: 1, resendHeavy: 1 })
  assert.deepEqual(r.body.managers.map((m) => [m.name, m.email_masked]), [['A', 'ab***@x.com'], ['-', 'a***@x.com']])
  db.fail.managers = { message: 'x' }
  assert.deepEqual(await call(managersRoute.GET, req('/api/admin/managers')), { status: 500, body: { success: false, error: '讀取玩家列表失敗' } })
})

// ───────────── #175：被加入的人要同意 ─────────────
const preview = (newId = NEW) => call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager?old_manager_id=${MEM}&new_manager_id=${newId}`))
const doTransfer = (newId = NEW) => call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: MEM, new_manager_id: newId }))
const NEEDS = '對方在這個聯盟沒有待處理的邀請或加入申請，不能直接把隊伍移轉給他。請先到聯盟首頁的「邀請玩家」送出邀請（或請對方送出加入申請），再回來移轉；聯盟已經選秀、鎖定名單或名額已滿而無法邀請時，請聯絡網站管理員協助移轉。'

test('#175 沒有待處理的邀請或申請：聯盟管理員預覽 404（不帶名稱）、移轉 403，不呼叫資料庫函式', async () => {
  asLeagueRole('Commissioner')
  db.tables.league_invites = []
  const p = await preview()
  assert.deepEqual(p, { status: 404, body: { success: false, error: NEEDS, code: 'TRANSFER_NEEDS_INVITE' } })
  assert.ok(!JSON.stringify(p.body).includes('Newbie'), '預覽不能洩漏名稱')
  // 不存在的帳號回一模一樣的內容：沒辦法用預覽分辨帳號存不存在
  assert.deepEqual(await preview('ffffffff-ffff-4fff-8fff-ffffffffffff'), p)
  assert.deepEqual(await doTransfer(), { status: 403, body: { success: false, error: NEEDS, code: 'TRANSFER_NEEDS_INVITE' } })
  assert.ok(!db.calls.some((c) => c.rpc))
})

test('#175 已經處理過的邀請（已接受／婉拒／取消）或已核准、已拒絕的申請不算同意', async () => {
  asLeagueRole('Commissioner')
  db.tables.league_invites = ['accepted', 'declined', 'cancelled'].map((status, i) => ({ id: `x${i}`, league_id: L, manager_id: NEW, status }))
  db.tables.league_join_requests = ['approved', 'rejected'].map((status, i) => ({ id: `y${i}`, league_id: L, manager_id: NEW, status }))
  assert.equal((await doTransfer()).status, 403)
  // 別的聯盟的邀請也不算
  db.tables.league_invites.push({ id: 'z', league_id: '22222222-2222-4222-8222-222222222222', manager_id: NEW, status: 'pending' })
  assert.equal((await doTransfer()).status, 403)
  assert.ok(!db.calls.some((c) => c.rpc))
})

test('#175 有待處理的邀請：可以移轉，完成後邀請標成已接受', async () => {
  asLeagueRole('Co-Commissioner', CO)
  assert.equal((await preview()).body.new_manager_name, 'Newbie')
  const r = await doTransfer()
  assert.equal(r.status, 200)
  assert.equal(r.body.consent, 'invite')
  const inv = db.tables.league_invites.find((i) => i.id === INV)
  assert.equal(inv.status, 'accepted')
  assert.ok(inv.decided_at)
})

test('#175 有待審核的加入申請：可以移轉，完成後申請標成已核准（decided_by = 執行移轉的人）', async () => {
  asLeagueRole('Co-Commissioner', CO)
  db.tables.league_invites = []
  db.tables.league_join_requests = [{ id: REQ, league_id: L, manager_id: NEW, status: 'pending' }]
  const p = await preview()
  assert.equal(p.status, 200)
  assert.equal(p.body.new_manager_name, 'Newbie')
  assert.equal(p.body.consent, 'join_request')
  const r = await doTransfer()
  assert.equal(r.status, 200)
  assert.equal(r.body.consent, 'join_request')
  assert.equal(db.tables.league_join_requests[0].status, 'approved')
  assert.equal(db.tables.league_join_requests[0].decided_by, CO)
})

test('#175 網站管理員（同時是聯盟管理員）沒有邀請也能移轉；預覽不帶對方名稱', async () => {
  asLeagueRole('Commissioner')
  db.tables.league_invites = []
  db.tables.admin = [{ manager_id: COMM }]
  const p = await preview()
  assert.equal(p.status, 200)
  assert.equal(p.body.new_manager_name, NEW)
  assert.equal(p.body.consent, 'none')
  assert.ok(!JSON.stringify(p.body).includes('Newbie'))
  assert.deepEqual(await preview('ffffffff-ffff-4fff-8fff-ffffffffffff'), { status: 404, body: { success: false, error: '找不到新玩家' } })
  const r = await doTransfer()
  assert.equal(r.status, 200)
  assert.equal(r.body.consent, 'none')
  assert.ok(db.calls.some((c) => c.rpc === 'transfer_league_manager'))
})

test('#175 資料庫函式拒絕移轉時，邀請維持待處理（沒有被用掉）', async () => {
  asLeagueRole('Commissioner')
  db.rpc.transfer_league_manager = () => ({ ok: false, status: 409, error: '新玩家已經是這個聯盟的成員' })
  assert.equal((await doTransfer()).status, 409)
  assert.equal(db.tables.league_invites[0].status, 'pending')
})

test('#175 邀請／申請資料表還沒建（SQL 未執行）時當作沒有同意紀錄；其他讀取錯誤回 500', async () => {
  asLeagueRole('Commissioner')
  db.fail.league_invites = { code: '42P01', message: 'relation "public.league_invites" does not exist' }
  assert.equal((await doTransfer()).status, 403)
  db.fail.league_join_requests = { code: '57014', message: 'canceling statement due to statement timeout' }
  const r = await quiet(() => doTransfer())
  assert.equal(r.status, 500)
  assert.ok(!db.calls.some((c) => c.rpc))
})

test('#175 標記邀請失敗不影響已完成的移轉（只記 log）', async () => {
  asLeagueRole('Commissioner')
  db.rpc.transfer_league_manager = () => { db.fail.league_invites = { message: 'boom' }; return { ok: true, updated_tables: [] } }
  const r = await quiet(() => doTransfer())
  assert.equal(r.status, 200)
})
