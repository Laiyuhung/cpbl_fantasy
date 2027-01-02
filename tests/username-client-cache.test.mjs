// /api/username 前端快取的跨帳號防護（#563）：
//   A 的延遲回應不能寫進 B 的記憶體或 sessionStorage；換帳號（A → B → A）時 A 的舊快取（可能已被降權）不能沿用；
//   同一帳號的有效快取仍然共用；重新整理頁面後（sessionStorage）同一帳號仍能沿用。
import test from 'node:test'
import assert from 'node:assert/strict'

// 只放前端會用到的 document.cookie 與 sessionStorage（node 沒有）
const store = new Map()
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)) },
  removeItem: (k) => { store.delete(k) },
}
let cookieUser = ''
Object.defineProperty(globalThis, 'document', { configurable: true, value: { get cookie() { return cookieUser ? `user_id=${cookieUser}` : '' } } })

const { getUsernameInfo, getCurrentUsername, primeUsernameInfo, clearUsernameCache } = await import('../src/lib/client/usernameClient.js')
const { getNavbarBootstrap, clearNavbarBootstrapCache } = await import('../src/lib/client/api/leagueRead.js')

const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const info = (userId, name, isAdmin) => ({ userId, name, email_verified: true, must_change_password: false, is_admin: isAdmin })
const tick = () => new Promise((r) => setTimeout(r, 0))

// 假的 fetch：每次呼叫排進佇列，由測試決定哪個先回來、回什麼
function installFetch() {
  const realFetch = globalThis.fetch
  const pending = []
  globalThis.fetch = (url) => {
    let resolve
    const p = new Promise((res) => { resolve = res })
    pending.push({ url: String(url), respond: (body) => resolve(new Response(JSON.stringify({ success: true, ...body }), { status: 200, headers: { 'Content-Type': 'application/json' } })) })
    return p
  }
  return { pending, restore: () => { globalThis.fetch = realFetch } }
}
const usernameCalls = (f) => f.pending.filter((c) => c.url.includes('/api/username')).length
function reset() { clearUsernameCache(); clearNavbarBootstrapCache(); store.clear(); cookieUser = '' }

test('同帳號有效快取仍共用：第二次不打 /api/username', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  const first = getUsernameInfo(); await tick()
  f.pending[0].respond({ name: '甲', email_verified: true, is_admin: true })
  await first
  const second = await getUsernameInfo()
  assert.equal(second.name, '甲')
  assert.equal(usernameCalls(f), 1)
})

test('bootstrap 填快取：同帳號之後不必再打 /api/username', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  primeUsernameInfo(info(A, '甲', true))
  assert.equal((await getCurrentUsername()).is_admin, true)
  assert.equal(usernameCalls(f), 0)
})

test('A 的 bootstrap 回應晚於 cookie 切到 B：不寫進 B 的記憶體與 sessionStorage，B 走 legacy 讀到自己的', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  const late = getNavbarBootstrap({ forceRefresh: true })
  cookieUser = B // 等回應的期間帳號切到 B
  f.pending[0].respond({ isGuest: false, user: info(A, '甲（管理員）', true), leagues: [] })
  await late
  assert.equal(store.size, 0, 'sessionStorage 不能被 A 的資料寫入')
  // B 走 legacy：必須打 /api/username 讀到 B，而不是命中 A 的資料
  const legacy = getCurrentUsername(); await tick()
  assert.equal(usernameCalls(f), 1, 'B 沒有快取，要重新確認身分')
  f.pending.at(-1).respond({ name: '乙', email_verified: true, is_admin: false })
  const me = await legacy
  assert.deepEqual({ userId: me.userId, name: me.name, is_admin: me.is_admin }, { userId: B, name: '乙', is_admin: false })
  // 模組快取也不能留著 A 的 bootstrap 資料
  const bootstrapAgain = getNavbarBootstrap(); await tick()
  assert.ok(f.pending.at(-1).url.includes('/api/navbar/bootstrap'), 'A 的 bootstrap 沒有被留在快取裡，要重新讀')
  f.pending.at(-1).respond({ isGuest: false, user: info(B, '乙', false), leagues: [] })
  assert.equal((await bootstrapAgain).user.userId, B)
})

test('A 的 /api/username 請求進行中 cookie 切到 B：A 的回應不寫進快取', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  const reqA = getUsernameInfo(); await tick()
  cookieUser = B
  f.pending[0].respond({ name: '甲', email_verified: true, is_admin: true })
  assert.equal((await reqA).name, '甲', '呼叫端拿到自己那次的回應')
  assert.equal(store.size, 0)
  const reqB = getUsernameInfo(); await tick()
  assert.equal(usernameCalls(f), 2, 'B 不會命中 A 的快取')
  f.pending[1].respond({ name: '乙', email_verified: true, is_admin: false })
  assert.equal((await reqB).name, '乙')
})

test('A → B → A：切回 A 時重新確認角色，不沿用 5 分鐘內 A 的舊管理員資料', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  primeUsernameInfo(info(A, '甲', true))
  assert.equal((await getCurrentUsername()).is_admin, true)
  cookieUser = B
  primeUsernameInfo(info(B, '乙', false))
  assert.equal((await getCurrentUsername()).name, '乙')
  cookieUser = A // A 在伺服器端已被降權
  const back = getCurrentUsername(); await tick()
  assert.equal(usernameCalls(f), 1, '切回 A：要重新打 /api/username')
  f.pending[0].respond({ name: '甲', email_verified: true, is_admin: false })
  const me = await back
  assert.equal(me.is_admin, false)
  assert.equal(me.name, '甲')
  // 重新確認之後同帳號快取照常共用
  await getCurrentUsername()
  assert.equal(usernameCalls(f), 1)
})

test('登出清快取之後才回來的請求不回填', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  const req = getUsernameInfo(); await tick()
  clearUsernameCache()
  f.pending[0].respond({ name: '甲', email_verified: true, is_admin: true })
  await req
  assert.equal(store.size, 0)
  const next = getUsernameInfo(); await tick()
  assert.equal(usernameCalls(f), 2, '快取是空的：重新打 API')
  f.pending[1].respond({ name: '甲', email_verified: true, is_admin: true })
  await next
})

test('重新整理頁面（模組重新載入）後，同帳號 sessionStorage 的快取仍可沿用', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  primeUsernameInfo(info(A, '甲', false))
  // 模擬重新整理：模組快取消失、sessionStorage 還在
  const saved = store.get('username_info_v1')
  assert.ok(saved)
  const fresh = await import(`../src/lib/client/usernameClient.js?reload=${Date.now()}`)
  const me = await fresh.getCurrentUsername()
  assert.equal(me.name, '甲')
  assert.equal(usernameCalls(f), 0)
  assert.equal(store.get('username_info_v1'), saved, '第一次呼叫不清 sessionStorage')
})

test('bootstrap 的 user 沒有 userId（舊格式）或和 cookie 不同：不填 username 快取', async (t) => {
  reset(); const f = installFetch(); t.after(() => { f.restore(); reset() })
  cookieUser = A
  primeUsernameInfo({ name: '無 id', must_change_password: false, is_admin: true })
  primeUsernameInfo(info(B, '乙', false))
  assert.equal(store.size, 0)
  const req = getUsernameInfo(); await tick()
  assert.equal(usernameCalls(f), 1)
  f.pending[0].respond({ name: '甲', email_verified: true, is_admin: false })
  assert.equal((await req).name, '甲')
})
