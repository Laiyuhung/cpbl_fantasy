// #315：名單領域 11 支 route 改成 withApi 宣告存取等級＋輸入 schema 後的合約。
// 直接呼叫 route handler；資料庫用假的 PostgREST 回應（不連任何真實服務），身分用 withApi 的 _auth 替換。
// 存取等級的靜態清單見 tests/route-auth.test.mjs 的 ROSTER_ACCESS。
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'

const { NextResponse } = await import('next/server')
const { _auth } = await import('../src/lib/server/handler.js')

const L = '11111111-1111-4111-8111-111111111111' // 聯盟
const ME = '22222222-2222-4222-8222-222222222222' // 登入者
const OTHER = '33333333-3333-4333-8333-333333333333'
const P = '44444444-4444-4444-8444-444444444444' // 球員
const C = '55555555-5555-4555-8555-555555555555' // Waiver 申請

// 假的 PostgREST：依「方法 資料表」或「資料表」回應；記錄每次呼叫（含 body）
let tables = {}
let calls = []
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  assert.equal(url.origin, 'https://db.test', '測試不能連到真實服務')
  const table = url.pathname.split('/').at(-1)
  const method = init.method || 'GET'
  calls.push({ key: `${method} ${table}`, search: url.search, body: init.body ? JSON.parse(init.body) : undefined })
  const res = tables[`${method} ${table}`] ?? tables[table] ?? []
  return new Response(JSON.stringify(res), { status: method === 'POST' ? 201 : 200, headers: { 'content-type': 'application/json' } })
}
test.after(() => { globalThis.fetch = realFetch })

// 身分：who.userId 為 null 代表沒登入；who.member 為 false 代表不是這個聯盟的成員
let who = { userId: ME, member: true }
let memberChecks = []
_auth.getSessionUserId = async () => who.userId
_auth.requireLeagueMember = async (leagueId) => {
  memberChecks.push(leagueId)
  if (!who.userId) return { errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
  if (!who.member) return { errorResponse: NextResponse.json({ success: false, error: '你不是這個聯盟的成員' }, { status: 403 }) }
  return { userId: who.userId, role: 'member', isSiteAdmin: false }
}
const reset = (t = {}, w = { userId: ME, member: true }) => { tables = t; calls = []; memberChecks = []; who = w }

const call = async (route, method, { query = '', body } = {}) => {
  const mod = await import(`../src/app/api/${route}/route.js`)
  const init = { method, headers: { 'content-type': 'application/json' } }
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body)
  const res = await mod[method](new Request(`http://localhost/api/${route}${query ? '?' + query : ''}`, init), { params: Promise.resolve({ leagueId: L }) })
  return { status: res.status, body: await res.json() }
}
const bad = (status, error) => ({ status, body: { success: false, error } })

// 每支 route 每個方法「看起來正常」的請求（用來測存取檢查：檢查不過就不會用到內容）
const lg = (p) => `league/[leagueId]/${p}`
const VALID = [
  [lg('roster'), 'GET', { query: `manager_id=${ME}` }],
  [lg('acquisitions'), 'GET', { query: `manager_id=${ME}` }],
  [lg('acquisitions/bulk'), 'POST', { body: {} }],
  [lg('ownership'), 'POST', { body: { player_id: P, manager_id: ME } }],
  [lg('ownership'), 'DELETE', { body: { player_id: P, manager_id: ME } }],
  [lg('roster/move'), 'POST', { body: { managerId: ME, playerId: P, targetPosition: 'BN', gameDate: '2099-01-01' } }],
  [lg('transaction/add-drop'), 'POST', { body: { managerId: ME, addPlayerId: P } }],
  [lg('transactions'), 'GET', {}],
  [lg('weekly-ip'), 'GET', { query: `manager_id=${ME}` }],
  ['waiver_claims', 'POST', { body: { league_id: L, manager_id: ME, player_id: P } }],
  ['waiver_claims/manage', 'GET', { query: `league_id=${L}&manager_id=${ME}` }],
  ['watched', 'GET', { query: `league_id=${L}&manager_id=${ME}` }],
  ['watched', 'POST', { body: { league_id: L, manager_id: ME, player_id: P } }],
  ['watched', 'DELETE', { body: { league_id: L, manager_id: ME, player_id: P } }],
]
const SESSION_ONLY = [
  ['waiver_claims/manage', 'DELETE', { body: { claim_id: C, manager_id: ME } }],
  ['waiver_claims/manage', 'PUT', { body: { claims_order: [{ id: C, priority: 1 }], manager_id: ME } }],
]

test('leagueMember：沒登入 401、不是成員 403，都不會碰資料庫；聯盟編號在 query／body 的也拿得到', async () => {
  for (const [route, method, opts] of VALID) {
    reset({}, { userId: null, member: false })
    assert.deepEqual(await call(route, method, opts), bad(401, '請先登入'), `${method} ${route}`)
    reset({}, { userId: ME, member: false })
    assert.deepEqual(await call(route, method, opts), bad(403, '你不是這個聯盟的成員'), `${method} ${route}`)
    assert.deepEqual(memberChecks, [L], `${method} ${route} 應該用聯盟 ${L} 檢查成員`)
    assert.deepEqual(calls, [], `${method} ${route} 不應該查資料庫`)
  }
})

test('waiver_claims/manage 的 DELETE／PUT 只要求登入：沒登入 401、不查成員', async () => {
  for (const [route, method, opts] of SESSION_ONLY) {
    reset({}, { userId: null, member: false })
    assert.deepEqual(await call(route, method, opts), bad(401, '請先登入'), `${method} ${route}`)
    assert.deepEqual(memberChecks, [])
    assert.deepEqual(calls, [])
  }
})

// 這些方法的 manager_id／managerId 是「自稱的操作者」；roster、acquisitions、weekly-ip 的 ?manager_id= 是「要看誰」，不在此列
const CLAIMS_SELF = new Set([
  `POST ${lg('ownership')}`, `DELETE ${lg('ownership')}`, `POST ${lg('roster/move')}`, `POST ${lg('transaction/add-drop')}`,
  'POST waiver_claims', 'GET waiver_claims/manage', 'DELETE waiver_claims/manage', 'PUT waiver_claims/manage',
  'GET watched', 'POST watched', 'DELETE watched',
])
test('自稱的 manager_id 不是登入者 → 403（在存取檢查之後），不會碰資料庫', async () => {
  const forge = (v) => JSON.parse(JSON.stringify(v).replaceAll(ME, OTHER))
  const checked = []
  for (const [route, method, opts] of [...VALID, ...SESSION_ONLY]) {
    if (!CLAIMS_SELF.has(`${method} ${route}`)) continue
    reset()
    assert.deepEqual(await call(route, method, forge(opts)), bad(403, '無權以其他使用者的身分操作'), `${method} ${route}`)
    assert.deepEqual(calls, [], `${method} ${route} 不應該查資料庫`)
    checked.push(`${method} ${route}`)
  }
  assert.equal(checked.length, CLAIMS_SELF.size)
})

test('schema：每支 route 至少一種不合格的輸入回 400，沿用原本的中文訊息，不會碰資料庫', async () => {
  const cases = [
    // 名單
    [lg('roster'), 'GET', { query: '' }, '缺少聯盟編號或玩家編號'],
    [lg('roster'), 'GET', { query: 'manager_id=abc' }, '玩家編號格式不正確'],
    [lg('roster'), 'GET', { query: `manager_id=${ME}&game_date=2027/03/01` }, '日期格式不正確'],
    // 加人次數
    [lg('acquisitions'), 'GET', { query: '' }, '缺少玩家編號'],
    [lg('acquisitions'), 'GET', { query: 'manager_id=abc' }, '玩家編號格式不正確'],
    [lg('acquisitions/bulk'), 'POST', { body: { manager_ids: 'abc' } }, '經理人編號清單格式不正確'],
    [lg('acquisitions/bulk'), 'POST', { body: { manager_ids: Array(101).fill(ME) } }, '經理人編號清單格式不正確'],
    // 加人／丟人
    [lg('ownership'), 'POST', { body: { manager_id: ME } }, '缺少聯盟編號、球員編號或玩家編號'],
    [lg('ownership'), 'POST', { body: { player_id: 'abc' } }, '找不到這位球員'],
    [lg('ownership'), 'DELETE', { body: {} }, '缺少聯盟編號、球員編號或玩家編號'],
    [lg('ownership'), 'DELETE', { body: { player_id: 'abc' } }, '球員編號格式不正確'],
    [lg('ownership'), 'POST', { body: '{oops' }, '請求內容格式不正確'],
    [lg('transaction/add-drop'), 'POST', { body: {} }, '缺少必要欄位'],
    [lg('transaction/add-drop'), 'POST', { body: { addPlayerId: P, dropPlayerId: 'abc' } }, '找不到這位球員'],
    // 名單移動
    [lg('roster/move'), 'POST', { body: { playerId: P, targetPosition: 'BN' } }, '缺少必要欄位'],
    [lg('roster/move'), 'POST', { body: { playerId: P, targetPosition: 'BN', gameDate: 'tomorrow' } }, '日期格式不正確'],
    [lg('roster/move'), 'POST', { body: { playerId: 'abc', targetPosition: 'BN', gameDate: '2099-01-01' } }, '球員編號格式不正確'],
    // 本週 IP
    [lg('weekly-ip'), 'GET', { query: '' }, '缺少玩家編號'],
    [lg('weekly-ip'), 'GET', { query: `manager_id=${ME}&source=xyz` }, '資料來源格式不正確'],
    [lg('weekly-ip'), 'GET', { query: `manager_id=${ME}&date=x` }, '日期格式不正確'],
    // Waiver 申請
    ['waiver_claims', 'POST', { body: { player_id: P } }, '缺少聯盟編號'],
    ['waiver_claims', 'POST', { body: { league_id: 'abc', player_id: P } }, '聯盟編號格式不正確'],
    ['waiver_claims', 'POST', { body: { league_id: L } }, '缺少必要欄位'],
    ['waiver_claims', 'POST', { body: { league_id: L, player_id: P, drop_player_id: 'abc' } }, '球員ID格式錯誤'],
    ['waiver_claims/manage', 'GET', { query: `manager_id=${ME}` }, '缺少聯盟編號或玩家編號'],
    ['waiver_claims/manage', 'GET', { query: `league_id=${L}` }, '缺少聯盟編號或玩家編號'],
    ['waiver_claims/manage', 'DELETE', { body: { manager_id: ME } }, '缺少 claim_id 或 manager_id'],
    ['waiver_claims/manage', 'DELETE', { body: { claim_id: 'abc', manager_id: ME } }, '申請編號格式不正確'],
    ['waiver_claims/manage', 'PUT', { body: { claims_order: 'abc', manager_id: ME } }, '請求內容格式錯誤'],
    ['waiver_claims/manage', 'PUT', { body: { claims_order: [] } }, '請求內容格式錯誤'],
    // 關注名單
    ['watched', 'GET', { query: 'league_id=abc' }, '聯盟編號格式不正確'],
    ['watched', 'GET', { query: '' }, '缺少聯盟編號'],
    ['watched', 'POST', { body: { league_id: L } }, '缺少必要欄位'],
    ['watched', 'DELETE', { body: { player_id: P } }, '缺少必要欄位'],
    ['watched', 'DELETE', { body: { league_id: L, player_id: 'abc' } }, '球員編號格式不正確'],
  ]
  for (const [route, method, opts, error] of cases) {
    reset()
    assert.deepEqual(await call(route, method, opts), bad(400, error), `${method} ${route} ${JSON.stringify(opts)}`)
    assert.deepEqual(calls, [], `${method} ${route} 不應該查資料庫`)
  }
  // 每支有輸入的 route、每個方法都至少有一個 400（transactions 沒有任何輸入）
  const covered = new Set(cases.map(([r, m]) => `${m} ${r}`))
  for (const [route, method] of [...VALID, ...SESSION_ONLY]) {
    if (route === lg('transactions')) continue
    assert.ok(covered.has(`${method} ${route}`), `${method} ${route} 沒有 schema 測試`)
  }
})

test('聯盟編號在 body 時：withApi 先讀 body 檢查成員，handler 仍拿得到同一份 body；寫入用登入者 id', async () => {
  reset({ 'POST watched_players': { id: 1, league_id: L, manager_id: ME, player_id: P } })
  const r = await call('watched', 'POST', { body: { league_id: L, player_id: P } })
  assert.deepEqual(r, { status: 200, body: { success: true, watched: { id: 1, league_id: L, manager_id: ME, player_id: P } } })
  assert.deepEqual(memberChecks, [L])
  assert.deepEqual(calls.map((c) => c.key), ['POST watched_players'])
  assert.deepEqual(calls[0].body, { league_id: L, manager_id: ME, player_id: P })

  reset()
  assert.deepEqual(await call('watched', 'DELETE', { body: { league_id: L, manager_id: ME, player_id: P } }), { status: 200, body: { success: true } })
  assert.deepEqual(calls.map((c) => c.key), ['DELETE watched_players'])
  assert.match(calls[0].search, new RegExp(`manager_id=eq.${ME}`))
})

test('waiver_claims/manage：取消與排序把登入者 id 交給資料庫函式', async () => {
  reset({ 'POST remove_waiver_claim': { ok: true } })
  assert.deepEqual(await call('waiver_claims/manage', 'DELETE', { body: { claim_id: C, manager_id: ME } }), { status: 200, body: { success: true } })
  assert.deepEqual(calls.map((c) => [c.key, c.body]), [['POST remove_waiver_claim', { p_manager_id: ME, p_claim_id: C }]])

  reset({ 'POST reorder_waiver_claims': { ok: true } })
  assert.deepEqual(await call('waiver_claims/manage', 'PUT', { body: { claims_order: [{ id: C, priority: 1 }], manager_id: ME } }), { status: 200, body: { success: true } })
  assert.deepEqual(calls.map((c) => [c.key, c.body]), [['POST reorder_waiver_claims', { p_manager_id: ME, p_claim_ids: [C] }]])
})
