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
const requestRoute = await import('../src/app/api/transfer-requests/[requestId]/route.js')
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
const OTHER = '77777777-7777-4777-8777-777777777777'
const SITE = '66666666-6666-4666-8666-666666666666'
const L2 = '22222222-2222-4222-8222-222222222222'

const realAuth = { ..._auth }
const asLeagueRole = (role, userId = COMM) => {
  _auth.requireLeagueRole = async () => ({ userId, role })
  _auth.requireLeagueMember = async () => ({ userId, role, isSiteAdmin: false })
}
// 網站管理員、不是這個聯盟的成員（leagueMember 存取等級回 isSiteAdmin: true）
const asOutsideSiteAdmin = (userId = SITE) => { _auth.requireLeagueMember = async () => ({ userId, role: null, isSiteAdmin: true }) }
const asUser = (userId) => { _auth.getSessionUserId = async () => userId }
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
    managers: [
      { manager_id: NEW, name: 'Newbie', email_address: 'new@example.com' }, { manager_id: COMM, name: 'Boss Name' }, { manager_id: CO, name: 'Co Name' },
      { manager_id: CO2, name: 'Co2 Name' }, { manager_id: MEM, name: 'Mem Name' }, { manager_id: OTHER, name: 'Other', email_address: 'other@example.com' }, { manager_id: SITE, name: 'Site Admin' },
    ],
    league_settings: [{ league_id: L, league_name: 'L1', created_at: '2026-01-01' }],
    league_invites: [],
    league_join_requests: [],
    league_transfer_requests: [],
    league_statuses: [{ league_id: L, status: 'in season' }], // 選秀進行中不能移轉（#477）：移轉類測試用允許的狀態
    notifications: [],
    admin: [],
  }
  db.calls = []
  db.rpc.transfer_league_manager = () => ({ ok: true, updated_tables: [{ table: 'league_members', affectedRows: 1 }] })
  db.sent = []
  db.rpc.notify_one = (args) => { db.sent.push(args); return null }
  // 資料庫函式 accept_league_transfer_request 的簡化版（真正的 SQL 另外在本機 Postgres 測過）
  db.rpc.accept_league_transfer_request = ({ p_request_id: id, p_manager_id: who }) => {
    const r = db.tables.league_transfer_requests.find((x) => x.id === id)
    if (!r || r.new_manager_id !== who) return { ok: false, status: 404, error: '找不到這個移轉請求' }
    if (r.status !== 'pending') return { ok: false, status: 409, error: '這個移轉請求已經處理過了', request_status: r.status }
    const res = db.rpc.transfer_league_manager({ p_league_id: r.league_id, p_old_manager_id: r.old_manager_id, p_new_manager_id: r.new_manager_id })
    r.status = res.ok ? 'accepted' : 'failed'
    return res.ok ? { ...res, league_id: r.league_id } : { ...res, request_status: 'failed' }
  }
}
beforeEach(() => { Object.assign(_auth, realAuth); seed() })
after(() => { Object.assign(_auth, realAuth); db.restore() })


// ───────────── 存取等級 ─────────────
test('transfer-manager：沒登入 401（requireLeagueMember 的回應原樣送出）；一般成員 403，不碰資料表也不呼叫資料庫函式', async () => {
  const { NextResponse } = await import('next/server')
  _auth.requireLeagueMember = async () => ({ errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) })
  assert.deepEqual(await call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager`)), { status: 401, body: { success: false, error: '請先登入' } })
  assert.equal(db.calls.length, 0)
  asLeagueRole('member', MEM)
  const denied = { status: 403, body: { success: false, error: '只有聯盟的管理員或共同管理員可以執行這個操作' } }
  assert.deepEqual(await call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager`)), denied)
  assert.deepEqual(await call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, { old_manager_id: CO, new_manager_id: NEW, mode: 'direct' })), denied)
  assert.ok(!db.calls.some((c) => c.rpc || (c.table && c.table !== 'admin')), '只查了網站管理員名單')
})

test('站台管理員類 route：沒通過 requireSiteAdmin 時回它的 403', async () => {
  const { NextResponse } = await import('next/server')
  _auth.requireSiteAdmin = async () => ({ errorResponse: NextResponse.json({ success: false, error: '沒有權限執行這個操作' }, { status: 403 }) })
  for (const h of [leaguesRoute.GET, managersRoute.GET, transactionsRoute.GET]) {
    assert.deepEqual(await call(h, req('/api/admin/x')), { status: 403, body: { success: false, error: '沒有權限執行這個操作' } })
  }
  assert.equal(db.calls.length, 0)
})

// ───────────── 移轉隊伍：預覽（#175）─────────────
const preview = (q) => call(transferRoute.GET, req(`/api/admin/leagues/${L}/transfer-manager${q ? `?${q}` : ''}`))
const send = (body) => call(transferRoute.POST, post(`/api/admin/leagues/${L}/transfer-manager`, body))

test('transfer-manager GET：用使用者 ID 或註冊信箱預覽兩邊的名稱；一般聯盟管理員不能直接移轉', async () => {
  asLeagueRole('Commissioner')
  const want = { success: true, league_id: L, old_manager_id: MEM, new_manager_id: NEW, old_manager_name: 'Mem Name', old_member_role: 'member', new_manager_name: 'Newbie', can_direct: false, can_transfer: true, blocked_reason: null, pending_request: null }
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=${NEW}`), { status: 200, body: want })
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=NEW@example.com`), { status: 200, body: want })
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_manager_id=${NEW}`), { status: 200, body: want }) // 舊參數名稱
  assert.deepEqual(await preview(), { status: 200, body: { success: true, requests: [], can_direct: false, can_transfer: true, blocked_reason: null } })
  assert.ok(!db.calls.some((c) => c.rpc || (c.method && c.method !== 'GET')), '預覽不寫入')
})

test('transfer-manager GET：缺參數 400、同一人 400、原玩家不是成員 404、管理員不能被移轉 403、找不到新玩家 404、已是成員 409', async () => {
  asLeagueRole('Commissioner')
  const err = (status, error) => ({ status, body: { success: false, error } })
  assert.deepEqual(await preview(`old_manager_id=${MEM}`), err(400, '缺少 leagueId、old_manager_id 或 new_manager_id'))
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=${MEM}`), err(400, '原玩家與新玩家不能是同一人'))
  assert.deepEqual(await preview(`old_manager_id=${NEW}&new_identifier=${OTHER}`), err(404, '原玩家不是這個聯盟的成員'))
  assert.deepEqual(await preview(`old_manager_id=${COMM}&new_identifier=${NEW}`), err(403, '管理員不能被移轉'))
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=ffffffff-ffff-4fff-8fff-ffffffffffff`), err(404, '找不到這位玩家，請確認使用者 ID 是否正確'))
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=nobody@example.com`), err(404, '找不到這位玩家，請確認註冊信箱是否正確'))
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=abc`), err(404, '請輸入對方的註冊信箱（含 @）或使用者 ID（個人資料頁可以複製）'))
  assert.deepEqual(await preview(`old_manager_id=${MEM}&new_identifier=${CO}`), err(409, '新玩家已經是這個聯盟的成員'))
})

test('副管理員不能把另一位副管理員的隊伍轉走（預覽與送出請求都擋，#267）；管理員、網站管理員可以', async () => {
  asLeagueRole('Co-Commissioner', CO)
  const msg = { status: 403, body: { success: false, error: '只有聯盟管理員可以移轉副管理員的隊伍' } }
  assert.deepEqual(await preview(`old_manager_id=${CO2}&new_identifier=${NEW}`), msg)
  assert.deepEqual(await send({ old_manager_id: CO2, new_manager_id: NEW }), msg)
  assert.equal(db.tables.league_transfer_requests.length, 0)
  asLeagueRole('Commissioner')
  assert.equal((await preview(`old_manager_id=${CO2}&new_identifier=${NEW}`)).status, 200)
  asOutsideSiteAdmin()
  assert.equal((await preview(`old_manager_id=${CO2}&new_identifier=${NEW}`)).status, 200)
})

// ───────────── 移轉隊伍：送出接手請求（#175）─────────────
test('#175 聯盟管理員送出接手請求：只建立請求並通知對方，隊伍不會變動', async () => {
  asLeagueRole('Co-Commissioner', CO)
  const before = Date.now()
  const r = await send({ old_manager_id: MEM, new_identifier: 'new@example.com' })
  assert.equal(r.status, 200)
  assert.ok(!db.calls.some((c) => c.rpc === 'transfer_league_manager' || c.rpc === 'accept_league_transfer_request'), '還沒移轉')
  const [row] = db.tables.league_transfer_requests
  assert.equal(db.tables.league_transfer_requests.length, 1)
  assert.deepEqual({ league: row.league_id, old: row.old_manager_id, nw: row.new_manager_id, by: row.requested_by }, { league: L, old: MEM, nw: NEW, by: CO })
  const days = (new Date(row.expires_at).getTime() - before) / 86400000
  assert.ok(days > 6.99 && days < 7.01, `7 天後過期（${days}）`)
  assert.deepEqual(r.body, {
    success: true, message: '已送出接手請求，對方接受後才會移轉', mode: 'request', league_id: L, old_manager_id: MEM, new_manager_id: NEW, new_manager_name: 'Newbie',
    request_id: row.id, link: `/transfer/${row.id}`, expires_at: row.expires_at, replaced: 0, notified: true,
  })
  assert.equal(db.sent.length, 1)
  assert.equal(db.sent[0].p_manager, NEW)
  assert.equal(db.sent[0].p_kind, 'league')
  assert.equal(db.sent[0].p_link, `/transfer/${row.id}`)
  assert.match(db.sent[0].p_body, /Co Name 想把「Mem」交給你管理/)
  // 列表與預覽看得到這筆等待中的請求
  const list = await preview()
  assert.equal(list.body.requests.length, 1)
  assert.equal(list.body.requests[0].new_manager_name, 'Newbie')
  assert.equal(list.body.requests[0].team_name, 'Mem')
  assert.deepEqual((await preview(`old_manager_id=${MEM}&new_identifier=${OTHER}`)).body.pending_request, { id: row.id, new_manager_name: 'Newbie', expires_at: row.expires_at })
})

test('#175 同一支隊伍重新送出：舊的請求改成已取消；新玩家已經在等別支隊伍時擋下', async () => {
  asLeagueRole('Commissioner')
  const first = (await send({ old_manager_id: MEM, new_manager_id: NEW })).body.request_id
  const second = await send({ old_manager_id: MEM, new_manager_id: OTHER })
  assert.equal(second.body.replaced, 1)
  const byId = Object.fromEntries(db.tables.league_transfer_requests.map((r) => [r.id, r.status]))
  assert.deepEqual(byId, { [first]: 'cancelled', [second.body.request_id]: 'pending' })
  assert.deepEqual(await send({ old_manager_id: CO, new_manager_id: OTHER }), { status: 409, body: { success: false, error: '這位玩家已經有一筆接手其他隊伍的請求還沒回覆，請先取消那一筆再送出' } })
  // 過期的不算在等
  db.tables.league_transfer_requests.find((r) => r.status === 'pending').expires_at = new Date(Date.now() - 1000).toISOString()
  assert.equal((await send({ old_manager_id: CO, new_manager_id: OTHER })).status, 200)
})

test('#175 取消請求：別的聯盟的請求 404、已處理過 409；未讀的通知一併收回', async () => {
  asLeagueRole('Commissioner')
  const id = (await send({ old_manager_id: MEM, new_manager_id: NEW })).body.request_id
  db.tables.notifications = [{ manager_id: NEW, dedupe_key: `transfer:${id}`, read_at: null }]
  db.tables.league_transfer_requests.push({ id: OTHER, league_id: L2, old_manager_id: MEM, new_manager_id: NEW, status: 'pending' })
  assert.deepEqual(await send({ action: 'cancel', request_id: OTHER }), { status: 404, body: { success: false, error: '找不到這個移轉請求' } })
  assert.deepEqual(await send({ action: 'cancel', request_id: id }), { status: 200, body: { success: true, cancelled: true } })
  assert.equal(db.tables.league_transfer_requests.find((r) => r.id === id).status, 'cancelled')
  assert.equal(db.tables.notifications.length, 0)
  assert.deepEqual(await send({ action: 'cancel', request_id: id }), { status: 409, body: { success: false, error: '這個移轉請求已經處理過了（對方可能已接受或婉拒）' } })
  assert.deepEqual(await send({ action: 'cancel' }), { status: 400, body: { success: false, error: '缺少請求編號' } })
})

test('#175 資料表還沒建（SQL 未執行）：列表當作沒有請求，送出回 503 提示', async () => {
  asLeagueRole('Commissioner')
  db.fail.league_transfer_requests = { code: '42P01', message: 'relation "public.league_transfer_requests" does not exist' }
  assert.deepEqual((await preview()).body, { success: true, requests: [], unavailable: true, can_direct: false, can_transfer: true, blocked_reason: null })
  db.fail.league_transfer_requests = { code: '42P01', message: 'relation "public.league_transfer_requests" does not exist' }
  const r = await send({ old_manager_id: MEM, new_manager_id: NEW })
  assert.equal(r.status, 503)
  assert.match(r.body.error, /20270155_league_transfer_requests\.sql/)
})

// ───────────── 移轉隊伍：網站管理員直接移轉 ─────────────
test('#175 只有網站管理員能直接移轉；聯盟管理員用 mode: direct 會被擋，不呼叫資料庫函式', async () => {
  asLeagueRole('Commissioner')
  assert.deepEqual(await send({ old_manager_id: MEM, new_manager_id: NEW, mode: 'direct' }), { status: 403, body: { success: false, error: '只有網站管理員可以不經對方同意直接移轉；請改用「送出接手請求」' } })
  assert.ok(!db.calls.some((c) => c.rpc))
})

test('#175 網站管理員（不是聯盟成員）直接移轉：寫入交給 transfer_league_manager，這支隊伍等待中的請求一併取消', async () => {
  asLeagueRole('Commissioner')
  const id = (await send({ old_manager_id: MEM, new_manager_id: OTHER })).body.request_id
  asOutsideSiteAdmin()
  assert.equal((await preview(`old_manager_id=${MEM}&new_identifier=${NEW}`)).body.can_direct, true)
  const r = await send({ old_player_id: MEM, new_player_id: NEW, mode: 'direct' }) // 舊別名照樣接受
  assert.deepEqual(r, { status: 200, body: { success: true, message: '玩家移轉完成', mode: 'direct', league_id: L, old_manager_id: MEM, new_manager_id: NEW, updated_tables: [{ table: 'league_members', affectedRows: 1 }] } })
  assert.deepEqual(db.calls.find((c) => c.rpc === 'transfer_league_manager').body, { p_league_id: L, p_old_manager_id: MEM, p_new_manager_id: NEW })
  assert.equal(db.tables.league_transfer_requests.find((x) => x.id === id).status, 'cancelled')
})

test('#175 同時是聯盟管理員的網站管理員也能直接移轉（查網站管理員名單）', async () => {
  asLeagueRole('Commissioner')
  db.tables.admin = [{ manager_id: COMM }]
  assert.equal((await preview(`old_manager_id=${MEM}&new_identifier=${NEW}`)).body.can_direct, true)
  assert.equal((await send({ old_manager_id: MEM, new_manager_id: NEW, mode: 'direct' })).status, 200)
})

test('#175 直接移轉：資料庫函式回 ok:false → 用它的 status、error、conflictedTables；連線錯誤 500；格式錯誤 400', async () => {
  asOutsideSiteAdmin()
  db.rpc.transfer_league_manager = () => ({ ok: false, status: 409, error: '新玩家在這個聯盟的部分資料表已經有資料，無法移轉', conflictedTables: ['transactions'] })
  assert.deepEqual(await send({ old_manager_id: MEM, new_manager_id: NEW, mode: 'direct' }),
    { status: 409, body: { success: false, error: '新玩家在這個聯盟的部分資料表已經有資料，無法移轉', conflictedTables: ['transactions'] } })
  db.rpc.transfer_league_manager = () => ({ ok: false })
  assert.deepEqual(await send({ old_manager_id: MEM, new_manager_id: NEW, mode: 'direct' }), { status: 500, body: { success: false, error: '移轉失敗' } })
  db.fail['rpc:transfer_league_manager'] = { message: 'boom' }
  assert.deepEqual(await quiet(() => send({ old_manager_id: MEM, new_manager_id: NEW, mode: 'direct' })), { status: 500, body: { success: false, error: '移轉失敗（boom）' } })
  assert.deepEqual(await send({ old_manager_id: 'x', new_manager_id: NEW, mode: 'direct' }), { status: 400, body: { success: false, error: '玩家代碼格式不正確' } })
})

// ───────────── 接手隊伍請求頁（被請求的人，#175）─────────────
const rctx = (id) => ctx({ requestId: id })
const readReq = (id) => call(requestRoute.GET, req(`/api/transfer-requests/${id}`), rctx(id))
const answer = (id, action) => call(requestRoute.POST, post(`/api/transfer-requests/${id}`, { action }), rctx(id))
async function pendingRequest() {
  asLeagueRole('Commissioner')
  const id = (await send({ old_manager_id: MEM, new_manager_id: NEW })).body.request_id
  db.sent = []
  db.calls = []
  return id
}

test('#175 接手頁：沒登入 401；不是請求對象、不存在、格式錯一律同一個 404', async () => {
  const id = await pendingRequest()
  asUser(null)
  assert.deepEqual(await readReq(id), { status: 401, body: { success: false, error: '請先登入' } })
  const nf = { status: 404, body: { success: false, error: '找不到這個移轉請求（可能不是給你的）' } }
  asUser(OTHER)
  assert.deepEqual(await readReq(id), nf)
  assert.deepEqual(await answer(id, 'accept'), nf)
  assert.deepEqual(await readReq(SITE), nf)
  assert.deepEqual(await readReq('abc'), nf)
  assert.ok(!db.calls.some((c) => c.rpc), '別人不能接受')
})

test('#175 接手頁：對象看得到聯盟、隊伍、送出的人；過期的顯示已過期', async () => {
  const id = await pendingRequest()
  asUser(NEW)
  const r = await readReq(id)
  assert.equal(r.status, 200)
  assert.deepEqual({ ...r.body, request: { ...r.body.request, created_at: undefined, expires_at: undefined } }, {
    success: true,
    request: { id, status: 'pending', created_at: undefined, expires_at: undefined, responded_at: null, failure_reason: null },
    league: { league_id: L, league_name: 'L1' }, team_name: 'Mem', old_manager_name: 'Mem Name', requester_name: 'Boss Name', accept_blocked_reason: null,
  })
  db.tables.league_transfer_requests[0].expires_at = new Date(Date.now() - 1000).toISOString()
  assert.equal((await readReq(id)).body.request.status, 'expired')
  assert.equal(db.tables.league_transfer_requests[0].status, 'expired')
  assert.deepEqual(await answer(id, 'accept'), { status: 409, body: { success: false, error: '這個請求已經過期，請聯盟管理員重新送出', status: 'expired' } })
})

test('#175 接受：在資料庫函式的同一個交易內移轉；通知送出的管理員與原成員', async () => {
  const id = await pendingRequest()
  asUser(NEW)
  assert.deepEqual(await answer(id, 'accept'), { status: 200, body: { success: true, accepted: true, league_id: L } })
  assert.deepEqual(db.calls.filter((c) => c.rpc && c.rpc !== 'notify_one').map((c) => [c.rpc, c.body]), [['accept_league_transfer_request', { p_request_id: id, p_manager_id: NEW }]])
  assert.equal(db.tables.league_transfer_requests[0].status, 'accepted')
  assert.deepEqual(db.sent.map((n) => [n.p_manager, n.p_title]).sort(), [[COMM, '「L1」的隊伍已完成移轉'], [MEM, '你在「L1」的隊伍已移交']].sort())
  assert.deepEqual(await answer(id, 'accept'), { status: 409, body: { success: false, error: '你已經接手這支隊伍了', status: 'accepted' } })
})

test('#175 接受時移轉檢查沒過：回資料庫函式的狀態與訊息，請求標成 failed', async () => {
  const id = await pendingRequest()
  asUser(NEW)
  db.rpc.transfer_league_manager = () => ({ ok: false, status: 404, error: '原玩家不是這個聯盟的成員' })
  assert.deepEqual(await answer(id, 'accept'), { status: 404, body: { success: false, error: '原玩家不是這個聯盟的成員', status: 'failed' } })
  assert.equal(db.tables.league_transfer_requests[0].status, 'failed')
  assert.equal(db.sent.length, 0, '失敗不通知')
})

test('#175 婉拒：請求結束、隊伍不動、通知送出的管理員；不支援的動作 400', async () => {
  const id = await pendingRequest()
  asUser(NEW)
  assert.deepEqual(await answer(id, 'whatever'), { status: 400, body: { success: false, error: '不支援的動作' } })
  assert.deepEqual(await answer(id, 'decline'), { status: 200, body: { success: true, declined: true } })
  assert.equal(db.tables.league_transfer_requests[0].status, 'declined')
  assert.ok(!db.calls.some((c) => c.rpc === 'accept_league_transfer_request' || c.rpc === 'transfer_league_manager'))
  assert.deepEqual(db.sent.map((n) => [n.p_manager, n.p_title]), [[COMM, '「L1」的接手請求被婉拒']])
  assert.deepEqual(await answer(id, 'decline'), { status: 409, body: { success: false, error: '你已經婉拒這個請求了', status: 'declined' } })
})

test('#175 通知失敗不影響請求（只記 log，回 notified: false 讓管理員改傳連結）', async () => {
  asLeagueRole('Commissioner')
  db.fail['rpc:notify_one'] = { message: 'down' }
  const r = await quiet(() => send({ old_manager_id: MEM, new_manager_id: NEW }))
  assert.equal(r.status, 200)
  assert.equal(r.body.notified, false)
  assert.equal(db.tables.league_transfer_requests[0].status, 'pending')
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


test('#503 後台聯盟監控：手動登錄、選秀前、還沒送出的聯盟回傳 manual_draft（逾期、已過硬停止）；其他聯盟是 null', async () => {
  const { manualDraftMonitor } = svc
  const now = new Date('2027-03-10T12:00:00+08:00')
  const manual = { draft_type: 'Manual Entry', manual_draft_deadline: '2027-03-08T23:59:00+08:00', start_scoring_on: '2027.3.28' }
  assert.deepEqual(manualDraftMonitor(manual, 'pre-draft', undefined, now), { state: 'none', deadline: '2027-03-08', overdue: true, pastHardStop: false })
  assert.deepEqual(manualDraftMonitor(manual, 'pre-draft', 'draft', now), { state: 'draft', deadline: '2027-03-08', overdue: true, pastHardStop: false })
  assert.equal(manualDraftMonitor({ ...manual, manual_draft_deadline: '2027-03-10T23:59:00+08:00' }, 'pre-draft', 'draft', now).overdue, false, '期限當天 23:59 前不算逾期')
  assert.equal(manualDraftMonitor({ ...manual, start_scoring_on: '2027.3.11' }, 'pre-draft', 'draft', now).pastHardStop, true, '開始計分日前 1 天起')
  assert.equal(manualDraftMonitor({ ...manual, start_scoring_on: '2027.3.12' }, 'pre-draft', 'draft', now).pastHardStop, false)
  assert.deepEqual(manualDraftMonitor(manual, 'pre-draft', 'submitted', now), { state: 'submitted', deadline: '2027-03-08', overdue: false, pastHardStop: false })
  assert.equal(manualDraftMonitor({ ...manual, manual_draft_deadline: null }, 'pre-draft', null, now).deadline, null)
  assert.equal(manualDraftMonitor({ ...manual, manual_draft_deadline: null }, 'pre-draft', null, now).overdue, false)
  assert.equal(manualDraftMonitor(manual, 'post-draft & pre-season', 'submitted', now), null)
  assert.equal(manualDraftMonitor({ ...manual, draft_type: 'Live Draft' }, 'pre-draft', null, now), null)
})

test('#503 leagues GET：手動登錄聯盟讀草稿列狀態，表還沒建（錯誤）時當作還沒開始；線上選秀聯盟不查', async () => {
  asSiteAdmin()
  db.tables.league_settings = [
    { league_id: L, league_name: '手動', draft_type: 'Manual Entry', manual_draft_deadline: '2020-01-01T23:59:00+08:00', start_scoring_on: '2099.3.28', created_at: '2026-12-01' },
    { league_id: L2, league_name: '線上', draft_type: 'Live Draft', start_scoring_on: '2099.3.28', created_at: '2026-12-02' },
  ]
  db.tables.league_statuses = [{ league_id: L, status: 'pre-draft' }, { league_id: L2, status: 'pre-draft' }]
  db.tables.league_offline_drafts = [{ league_id: L, state: 'draft' }]
  let body = await (await leaguesRoute.GET(req('/api/admin/leagues'))).json()
  const byId = Object.fromEntries(body.leagues.map((l) => [l.league_id, l]))
  assert.deepEqual(byId[L].manual_draft, { state: 'draft', deadline: '2020-01-01', overdue: true, pastHardStop: false })
  assert.equal(byId[L2].manual_draft, null)
  delete db.tables.league_offline_drafts
  body = await (await leaguesRoute.GET(req('/api/admin/leagues'))).json()
  assert.equal(body.leagues.find((l) => l.league_id === L).manual_draft.state, 'none')
})

test('聯盟列表帶出 renewed_from（後台把續開的盟串在一起顯示）', async () => {
  asSiteAdmin()
  db.tables.league_settings = [
    { league_id: L, league_name: '去年', created_at: '2026-01-01' },
    { league_id: L2, league_name: '今年', created_at: '2027-01-01', renewed_from: L },
  ]
  db.tables.league_statuses = []
  const body = await (await leaguesRoute.GET(req('/api/admin/leagues'))).json()
  const byId = Object.fromEntries(body.leagues.map((l) => [l.league_id, l]))
  assert.equal(byId[L].renewed_from, null)
  assert.equal(byId[L2].renewed_from, L)
})
