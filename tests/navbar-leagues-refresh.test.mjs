// 側欄聯盟清單重讀規則（src/lib/client/navbarLeaguesRefresh.js）：
// 站內切頁、視窗 focus、分頁切回來時重讀，但有 30 秒下限、同時只一個、遲到的回應不覆蓋、失敗保留舊清單、登出後不寫回。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  LEAGUES_REFETCH_MIN_INTERVAL_MS,
  shouldRefetchLeagues,
  createLatestWinsGate,
  createNavbarController,
} from '../src/lib/client/navbarLeaguesRefresh.js'

const MIN = 30_000

// ── shouldRefetchLeagues ───────────────────────────────────────────
test('下限預設 30 秒', () => {
  assert.equal(LEAGUES_REFETCH_MIN_INTERVAL_MS, 30_000)
})

test('距離上次成功讀取未滿 30 秒不重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 100_000 + MIN - 1, lastFetchedAt: 100_000, inFlight: false, userId: 'u1', minIntervalMs: MIN }), false)
  assert.equal(shouldRefetchLeagues({ now: 100_000, lastFetchedAt: 100_000, inFlight: false, userId: 'u1' }), false)
})

test('滿 30 秒重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 100_000 + MIN, lastFetchedAt: 100_000, inFlight: false, userId: 'u1', minIntervalMs: MIN }), true)
  assert.equal(shouldRefetchLeagues({ now: 100_000 + MIN + 5000, lastFetchedAt: 100_000, inFlight: false, userId: 'u1' }), true)
})

test('從沒讀過（lastFetchedAt 為 0）就重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 5, lastFetchedAt: 0, inFlight: false, userId: 'u1' }), true)
})

test('正在進行中不重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: true, userId: 'u1' }), false)
})

test('沒有 userId（訪客）不重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: false, userId: '' }), false)
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: false, userId: null }), false)
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: false, userId: undefined }), false)
})

// ── createLatestWinsGate ──────────────────────────────────────────
test('後送的請求先回來：較早的請求晚到時不能寫入', () => {
  const gate = createLatestWinsGate()
  const older = gate.begin()
  const newer = gate.begin()
  assert.equal(gate.tryCommit(newer), true)
  assert.equal(gate.tryCommit(older), false)
})

test('依序回來：兩個都能寫入', () => {
  const gate = createLatestWinsGate()
  const a = gate.begin()
  const b = gate.begin()
  assert.equal(gate.tryCommit(a), true)
  assert.equal(gate.tryCommit(b), true)
})

test('invalidate 之後，之前送出的請求全部作廢', () => {
  const gate = createLatestWinsGate()
  const a = gate.begin()
  gate.invalidate()
  assert.equal(gate.tryCommit(a), false)
  const b = gate.begin()
  assert.equal(gate.tryCommit(b), true)
})

// ── createNavbarController ─────────────────────────────────────────
// 每個載入函式都回傳可由測試決定何時回來的 Promise，用來重現各來源的請求交錯
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

const U1 = 'u1'
const userBody = (leagues, userId = U1) => ({ isGuest: false, createLeagueDisabled: false, user: { userId, name: `name-${userId}`, is_admin: false }, leagues })
const guestBody = () => ({ isGuest: true, createLeagueDisabled: false, user: null, leagues: [] })

function setup({ startAt = 1_000_000, cacheFetchedAt = 0 } = {}) {
  const state = { now: startAt, user: null, leagues: [], errors: [], createLeagueDisabled: null, cacheFetchedAt }
  const calls = { bootstrap: [], legacy: [], managers: [] }
  const controller = createNavbarController({
    loadBootstrap: (opts) => { const d = deferred(); calls.bootstrap.push({ opts, d }); return d.promise },
    getBootstrapFetchedAt: () => state.cacheFetchedAt,
    loadLegacy: () => { const d = deferred(); calls.legacy.push({ d }); return d.promise },
    loadManagerLeagues: (uid) => { const d = deferred(); calls.managers.push({ uid, d }); return d.promise },
    onUser: (u) => { state.user = u },
    onClearUser: () => { state.user = null; state.leagues = [] },
    onLeagues: (l) => { state.leagues = l },
    onCreateLeagueDisabled: (v) => { state.createLeagueDisabled = v },
    onError: (err) => state.errors.push(err),
    now: () => state.now,
    minIntervalMs: MIN,
  })
  return { state, calls, controller }
}

// 先登入成使用者 u1、聯盟 ['old']（以強制讀取，計時從 now 開始）
async function loggedIn(opts) {
  const ctx = setup(opts)
  const p = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.resolve(userBody(['old']))
  await p
  return ctx
}

test('控制器：初次載入寫入使用者與聯盟，30 秒內不重讀、滿 30 秒重讀（強制讀取）', async () => {
  const { state, calls, controller } = await loggedIn()
  assert.equal(state.user.userId, U1)
  assert.deepEqual(state.leagues, ['old'])
  assert.equal(controller.getLastFetchedAt(), state.now)
  state.now += MIN - 1
  assert.equal(controller.maybeRefresh(), null)
  state.now += 1
  const p = controller.maybeRefresh()
  assert.ok(p)
  assert.deepEqual(calls.bootstrap.at(-1).opts, { forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(userBody(['new']))
  assert.equal(await p, true)
  assert.deepEqual(state.leagues, ['new'])
})

test('控制器：初次載入用到舊快取時，以快取讀到的時間計算下限（超過 30 秒就馬上重讀）', async () => {
  const ctx = setup({ cacheFetchedAt: 1_000_000 - MIN - 1 })
  const p = ctx.controller.hydrate()
  assert.deepEqual(ctx.calls.bootstrap[0].opts, { forceRefresh: false })
  ctx.calls.bootstrap[0].d.resolve(userBody(['cached']))
  await p
  assert.equal(ctx.controller.getLastFetchedAt(), 1_000_000 - MIN - 1)
  assert.ok(ctx.controller.maybeRefresh())
})

test('控制器：已有重讀在進行中就不再送；沒有使用者不送', async () => {
  const { calls, controller } = await loggedIn()
  const guest = setup()
  assert.equal(guest.controller.maybeRefresh(), null)
  assert.equal(guest.calls.bootstrap.length, 0)

  controller.logout()
  assert.equal(controller.maybeRefresh(), null)
  const again = await loggedIn()
  again.state.now += MIN
  const p = again.controller.maybeRefresh()
  assert.equal(again.controller.maybeRefresh(), null)
  assert.equal(again.controller.isInFlight(), true)
  again.calls.bootstrap.at(-1).d.resolve(userBody([]))
  await p
  assert.equal(again.controller.isInFlight(), false)
  assert.equal(calls.bootstrap.length, 1)
})

test('控制器：重讀失敗保留舊清單、記錄錯誤，不更新時間，下一次馬上重試', async () => {
  const { state, calls, controller } = await loggedIn()
  const okAt = controller.getLastFetchedAt()
  state.now += MIN
  const p = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.reject(new Error('boom'))
  assert.equal(await p, false)
  assert.deepEqual(state.leagues, ['old'])
  assert.equal(state.errors.length, 1)
  assert.equal(controller.getLastFetchedAt(), okAt)
  assert.ok(controller.maybeRefresh(), '失敗不計入下限，下一次觸發要能重試')
})

test('控制器：使用者登出後，遲到的重讀回應不能把清單寫回來', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const p = controller.maybeRefresh()
  controller.logout()
  assert.equal(state.user, null)
  calls.bootstrap.at(-1).d.resolve(userBody(['should-not-come-back']))
  assert.equal(await p, false)
  assert.deepEqual(state.leagues, [])
  assert.equal(state.user, null)
})

test('控制器：重讀讀到訪客：不清空側欄（可能是伺服器暫時無法確認登入），但算讀過（不會每次切頁都再打）', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const p1 = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve(guestBody())
  assert.equal(await p1, false)
  assert.deepEqual(state.leagues, ['old'])
  assert.equal(state.user.userId, U1)
  assert.equal(controller.getLastFetchedAt(), state.now)
  assert.equal(controller.maybeRefresh(), null)
})

test('控制器：重讀讀到別的使用者（別的分頁換了帳號）：視為較新的身分，切換過去並寫入新帳號的清單', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const p = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve(userBody(['x'], 'someone-else'))
  assert.equal(await p, true)
  assert.equal(state.user.userId, 'someone-else')
  assert.deepEqual(state.leagues, ['x'])
})

// 審查必修 2：舊的 auth-changed 回應晚於新的 focus 重讀回來
test('交錯：舊 auth-changed 晚於新 focus 回來 → 保留 focus 的新資料', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  const focusReq = calls.bootstrap.at(-1)
  focusReq.d.resolve(userBody(['B']))
  assert.equal(await focus, true)
  assert.deepEqual(state.leagues, ['B'])
  authReq.d.resolve(userBody(['A']))
  await auth // 同一使用者：身分照樣更新，但聯盟清單以較晚送出的 focus 為準
  assert.deepEqual(state.leagues, ['B'])
  assert.equal(state.user.userId, U1)
})

// 審查必修 2：較新的訪客回應已清空，舊的登入回應晚到
test('交錯：舊 auth-changed（登入）晚於新 auth-changed（訪客）回來 → 維持清空', async () => {
  const { state, calls, controller } = await loggedIn()
  const older = controller.hydrate({ forceRefresh: true })
  const olderReq = calls.bootstrap.at(-1)
  const newer = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(guestBody())
  await newer
  assert.equal(state.user, null)
  assert.deepEqual(state.leagues, [])
  olderReq.d.resolve(userBody(['A']))
  assert.equal(await older, false)
  assert.equal(state.user, null)
  assert.deepEqual(state.leagues, [])
  assert.equal(controller.getUserId(), '')
})

test('交錯：較早的訪客回應晚於較新的登入回應回來 → 保留登入（不會被舊的訪客回應登出）', async () => {
  const ctx = setup()
  const older = ctx.controller.hydrate({ forceRefresh: true })
  const olderReq = ctx.calls.bootstrap.at(-1)
  const newer = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.resolve(userBody(['A']))
  await newer
  olderReq.d.resolve(guestBody())
  assert.equal(await older, false)
  assert.equal(ctx.state.user.userId, U1)
  assert.deepEqual(ctx.state.leagues, ['A'])
})

// 審查建議 1：leagues-changed 的舊回應晚於新的 auth-changed 回來
test('交錯：舊 leagues-changed 晚於新 auth-changed 回來 → 保留 auth-changed 的新資料', async () => {
  const { state, calls, controller } = await loggedIn()
  const lc = controller.refreshManagerLeagues()
  assert.equal(calls.managers.at(-1).uid, U1)
  const auth = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(userBody(['B']))
  await auth
  assert.deepEqual(state.leagues, ['B'])
  calls.managers.at(-1).d.resolve(['A'])
  assert.equal(await lc, false)
  assert.deepEqual(state.leagues, ['B'])
})

test('交錯：leagues-changed 回來時使用者已登出 → 不寫入', async () => {
  const { state, calls, controller } = await loggedIn()
  const lc = controller.refreshManagerLeagues()
  controller.logout()
  calls.managers.at(-1).d.resolve(['A'])
  assert.equal(await lc, false)
  assert.deepEqual(state.leagues, [])
})

test('leagues-changed 照舊打 /api/managers/leagues，且不受 30 秒下限影響', async () => {
  const { state, calls, controller } = await loggedIn()
  const p = controller.refreshManagerLeagues()
  assert.equal(calls.managers.length, 1)
  calls.managers[0].d.resolve(['C'])
  assert.equal(await p, true)
  assert.deepEqual(state.leagues, ['C'])
  assert.equal(controller.getLastFetchedAt(), state.now)
})

// 審查必修 3：markFetched（現在是別的來源寫入）作廢的重讀，回來後不能改時間
test('交錯：重讀進行中 leagues-changed 先寫入 → 舊重讀回來不寫清單、不改時間，31 秒後可以再重讀', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const focus = controller.maybeRefresh()
  const focusReq = calls.bootstrap.at(-1)
  const lc = controller.refreshManagerLeagues()
  calls.managers.at(-1).d.resolve(['C'])
  await lc
  const committedAt = state.now
  assert.deepEqual(state.leagues, ['C'])
  assert.equal(controller.getLastFetchedAt(), committedAt)
  assert.equal(controller.isInFlight(), false, '被取代的重讀不再佔著進行中')

  state.now += 10_000
  focusReq.d.resolve(userBody(['stale']))
  assert.equal(await focus, false)
  assert.deepEqual(state.leagues, ['C'])
  assert.equal(controller.getLastFetchedAt(), committedAt, '作廢的請求不能延後下一次重讀')

  state.now = committedAt + MIN + 1000
  assert.ok(controller.maybeRefresh(), '距離真正寫入已 31 秒，要能重讀')
})

test('交錯：被取代的舊重讀晚回來時，它的 finally 不會清掉之後新送出的重讀', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const oldFocus = controller.maybeRefresh()
  const oldReq = calls.bootstrap.at(-1)
  const lc = controller.refreshManagerLeagues()
  calls.managers.at(-1).d.resolve(['C'])
  await lc
  state.now += MIN
  const newFocus = controller.maybeRefresh()
  assert.ok(newFocus)
  const newReq = calls.bootstrap.at(-1)
  oldReq.d.resolve(userBody(['stale']))
  await oldFocus
  assert.equal(controller.isInFlight(), true, '新的重讀仍在進行中')
  assert.equal(controller.maybeRefresh(), null, '不會因此重複送出')
  newReq.d.resolve(userBody(['fresh']))
  assert.equal(await newFocus, true)
  assert.deepEqual(state.leagues, ['fresh'])
})

test('交錯：較早送出的 auth-changed 在重讀進行中寫入 → 較晚送出的重讀仍可寫入（以送出順序為準）', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  const focusReq = calls.bootstrap.at(-1)
  authReq.d.resolve(userBody(['A']))
  assert.equal(await auth, true)
  assert.equal(controller.isInFlight(), true)
  focusReq.d.resolve(userBody(['B']))
  assert.equal(await focus, true)
  assert.deepEqual(state.leagues, ['B'])
})

// 第二輪複審必修：切換帳號 A → B 時，只更新聯盟的請求不能擋住身分同步
const adminBody = (leagues, userId) => ({ isGuest: false, createLeagueDisabled: false, user: { userId, name: `name-${userId}`, is_admin: true }, leagues })

async function loggedInAsAdminA() {
  const ctx = setup()
  const p = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.resolve(adminBody(['A-league'], 'uA'))
  await p
  assert.equal(ctx.state.user.isAdmin, true)
  return ctx
}

test('切換帳號：A 的 leagues-changed 在 B 的身分同步回來前先回（403 被轉成空陣列）→ 最後顯示 B', async () => {
  const { state, calls, controller } = await loggedInAsAdminA()
  const auth = controller.hydrate({ forceRefresh: true }) // cookie 已換成 B
  const authReq = calls.bootstrap.at(-1)
  const lc = controller.refreshManagerLeagues()
  assert.equal(calls.managers.at(-1).uid, 'uA', '仍用 A 的 user_id 送出')
  calls.managers.at(-1).d.resolve([]) // 既有 client 把 403 轉成空陣列
  await lc
  authReq.d.resolve(userBody(['B-league'], 'uB'))
  assert.equal(await auth, true)
  assert.equal(state.user.userId, 'uB')
  assert.equal(state.user.name, 'name-uB')
  assert.equal(state.user.isAdmin, false, '不保留 A 的管理員狀態')
  assert.deepEqual(state.leagues, ['B-league'])
  assert.equal(controller.getUserId(), 'uB')
})

test('切換帳號：A 的聯盟資料在 B 寫入後才回來 → 不覆蓋 B', async () => {
  const { state, calls, controller } = await loggedInAsAdminA()
  const lc = controller.refreshManagerLeagues()
  const lcReq = calls.managers.at(-1)
  const auth = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  await auth
  lcReq.d.resolve(['A-league'])
  assert.equal(await lc, false)
  assert.deepEqual(state.leagues, ['B-league'])
  assert.equal(state.user.userId, 'uB')
})

test('切換帳號：A 的 focus 重讀先讀到 B → 立刻切換成 B；之後較早送出的 B 身分同步回來不影響，再 focus 以 B 的身分更新', async () => {
  const { state, calls, controller } = await loggedInAsAdminA()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  assert.equal(await focus, true)
  assert.equal(state.user.userId, 'uB')
  assert.equal(state.user.isAdmin, false)
  assert.deepEqual(state.leagues, ['B-league'])
  authReq.d.resolve(userBody(['B-league-older'], 'uB'))
  assert.equal(await auth, false, '較早送出的身分同步已被較新的重讀取代')
  assert.equal(state.user.userId, 'uB')
  assert.deepEqual(state.leagues, ['B-league'])

  state.now += MIN
  const again = controller.maybeRefresh()
  assert.ok(again, '切換完成後 focus 以 B 的身分重讀')
  calls.bootstrap.at(-1).d.resolve(userBody(['B-league-2'], 'uB'))
  assert.equal(await again, true)
  assert.deepEqual(state.leagues, ['B-league-2'])
})

test('切換帳號：A 的重讀進行中，B 的身分同步先寫入 → A 的重讀晚回不寫入、也不再佔著進行中', async () => {
  const { state, calls, controller } = await loggedInAsAdminA()
  state.now += MIN
  const focus = controller.maybeRefresh()
  const focusReq = calls.bootstrap.at(-1)
  const auth = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  await auth
  assert.equal(controller.isInFlight(), false)
  focusReq.d.resolve(adminBody(['A-league'], 'uA'))
  assert.equal(await focus, false)
  assert.deepEqual(state.leagues, ['B-league'])
  assert.equal(state.user.isAdmin, false)
})

test('切換帳號：較早送出的 A 身分同步晚於較新的 B 身分同步回來 → 維持 B', async () => {
  const { state, calls, controller } = await loggedInAsAdminA()
  const older = controller.hydrate({ forceRefresh: true })
  const olderReq = calls.bootstrap.at(-1)
  const newer = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  await newer
  olderReq.d.resolve(adminBody(['A-league'], 'uA'))
  assert.equal(await older, false)
  assert.equal(state.user.userId, 'uB')
  assert.equal(state.user.isAdmin, false)
  assert.deepEqual(state.leagues, ['B-league'])
})

test('同一使用者：身分同步進行中，較晚送出的 leagues-changed 先寫入 → 身分同步照樣更新身分，但不蓋掉較新的清單', async () => {
  const { state, calls, controller } = await loggedIn()
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const lc = controller.refreshManagerLeagues()
  calls.managers.at(-1).d.resolve(['newer'])
  assert.equal(await lc, true)
  authReq.d.resolve({ ...userBody(['older']), user: { userId: U1, name: 'renamed', is_admin: true } })
  assert.equal(await auth, true)
  assert.equal(state.user.name, 'renamed')
  assert.equal(state.user.isAdmin, true)
  assert.deepEqual(state.leagues, ['newer'])
})

// 第三輪複審必修 1：較舊的訪客回應不能清掉較新、已確認登入的結果
test('交錯：舊 auth-changed 回訪客，較新的 focus 已讀到登入（乙）→ 舊訪客回應不清空，31 秒後仍會重讀', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve(userBody(['B']))
  assert.equal(await focus, true)
  assert.deepEqual(state.leagues, ['B'])
  authReq.d.resolve(guestBody())
  assert.equal(await auth, false)
  assert.equal(state.user.userId, U1)
  assert.deepEqual(state.leagues, ['B'])
  assert.equal(controller.getUserId(), U1)
  state.now += MIN + 1000
  assert.ok(controller.maybeRefresh(), '使用者沒被清掉，之後照常重讀')
})

test('交錯：較早送出的 focus（登入）晚於較新的 auth-changed（訪客）回來 → 維持訪客，不把登入寫回', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const focus = controller.maybeRefresh()
  const focusReq = calls.bootstrap.at(-1)
  const auth = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.resolve(guestBody())
  await auth
  assert.equal(state.user, null)
  focusReq.d.resolve(userBody(['A']))
  assert.equal(await focus, false)
  assert.equal(state.user, null)
  assert.deepEqual(state.leagues, [])
  assert.equal(controller.getUserId(), '')
})

test('交錯：重讀讀到訪客（不算身分證據）時，較早送出的登入身分同步照常寫入', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve(guestBody())
  assert.equal(await focus, false)
  assert.equal(state.user.userId, U1, '重讀讀到訪客不清空')
  authReq.d.resolve({ ...userBody(['renamed-league']), user: { userId: U1, name: 'renamed', is_admin: false } })
  assert.equal(await auth, true)
  assert.equal(state.user.name, 'renamed')
  assert.deepEqual(state.leagues, ['renamed-league'])
})

test('重讀不改「暫停開放建立聯盟」的狀態（只有初次載入與 auth-changed 會改）', async () => {
  const { state, calls, controller } = await loggedIn()
  assert.equal(state.createLeagueDisabled, false)
  state.now += MIN
  const p = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve({ ...userBody(['x']), createLeagueDisabled: true })
  await p
  assert.equal(state.createLeagueDisabled, false)
})

// 第三輪複審必修 2：換帳號時立刻清掉舊帳號的清單
function trackLeagues(ctx) {
  const history = []
  const orig = ctx.state
  let value = orig.leagues
  Object.defineProperty(orig, 'leagues', { configurable: true, get: () => value, set: (v) => { value = v; history.push(v) } })
  return history
}

test('切換帳號走 bootstrap：先清空舊清單，再寫入新帳號的清單', async () => {
  const ctx = await loggedInAsAdminA()
  const history = trackLeagues(ctx)
  const auth = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  await auth
  assert.deepEqual(history, [[], ['B-league']])
})

async function switchToBViaLegacy() {
  const ctx = await loggedInAsAdminA()
  const auth = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.reject(new Error('500'))
  await flush()
  ctx.calls.legacy.at(-1).d.resolve({ createLeagueDisabled: false, user: { userId: 'uB', name: 'name-uB', is_admin: false } })
  await flush()
  return { ...ctx, auth }
}

test('切換帳號走 legacy：B 的身分出現時 A 的清單已清空，等 B 的聯盟期間不顯示 A 的', async () => {
  const { state, calls, auth } = await switchToBViaLegacy()
  assert.equal(state.user.userId, 'uB')
  assert.equal(state.user.isAdmin, false)
  assert.deepEqual(state.leagues, [], '等待 B 的聯盟時不能顯示 A 的')
  assert.equal(calls.managers.at(-1).uid, 'uB')
  calls.managers.at(-1).d.resolve(['B-league'])
  assert.equal(await auth, true)
  assert.deepEqual(state.leagues, ['B-league'])
})

test('切換帳號走 legacy：B 的聯盟請求網路失敗 → 不顯示 A 的清單；下一次觸發馬上重試並顯示 B 的', async () => {
  const { state, calls, controller, auth } = await switchToBViaLegacy()
  calls.managers.at(-1).d.reject(new Error('network'))
  assert.equal(await auth, false)
  assert.deepEqual(state.leagues, [])
  assert.equal(state.user.userId, 'uB')
  const retry = controller.maybeRefresh()
  assert.ok(retry, '新帳號還沒讀過聯盟，不受 30 秒下限限制')
  calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  assert.equal(await retry, true)
  assert.deepEqual(state.leagues, ['B-league'])
})

test('切換帳號走 legacy：A 之前送出的 leagues-changed 晚回來也不寫進 B', async () => {
  const ctx = await loggedInAsAdminA()
  const lc = ctx.controller.refreshManagerLeagues()
  const lcReq = ctx.calls.managers.at(-1)
  const auth = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.reject(new Error('500'))
  await flush()
  ctx.calls.legacy.at(-1).d.resolve({ createLeagueDisabled: false, user: { userId: 'uB', name: 'name-uB' } })
  await flush()
  lcReq.d.resolve(['A-league'])
  assert.equal(await lc, false)
  assert.deepEqual(ctx.state.leagues, [])
  ctx.calls.managers.at(-1).d.resolve(['B-league'])
  await auth
  assert.deepEqual(ctx.state.leagues, ['B-league'])
})

test('同一使用者走 legacy（bootstrap 失敗）且聯盟讀取失敗 → 保留原本的清單', async () => {
  const { state, calls, controller } = await loggedIn()
  const auth = controller.hydrate({ forceRefresh: true })
  calls.bootstrap.at(-1).d.reject(new Error('500'))
  await flush()
  calls.legacy.at(-1).d.resolve({ createLeagueDisabled: false, user: { userId: U1, name: 'name-u1' } })
  await flush()
  assert.deepEqual(state.leagues, ['old'], '同一使用者不清空')
  calls.managers.at(-1).d.reject(new Error('network'))
  assert.equal(await auth, false)
  assert.deepEqual(state.leagues, ['old'])
  assert.equal(state.user.userId, U1)
})

test('legacy 聯盟讀取進行中使用者登出 → 回來不寫入', async () => {
  const { state, calls, controller, auth } = await switchToBViaLegacy()
  controller.logout()
  calls.managers.at(-1).d.resolve(['B-league'])
  assert.equal(await auth, false)
  assert.equal(state.user, null)
  assert.deepEqual(state.leagues, [])
})

test('切換帳號後 B 自己的 leagues-changed 正常寫入；A 更早的請求不寫', async () => {
  const ctx = await loggedInAsAdminA()
  const lcA = ctx.controller.refreshManagerLeagues()
  const lcAReq = ctx.calls.managers.at(-1)
  const auth = ctx.controller.hydrate({ forceRefresh: true })
  ctx.calls.bootstrap.at(-1).d.resolve(userBody(['B-league'], 'uB'))
  await auth
  const lcB = ctx.controller.refreshManagerLeagues()
  assert.equal(ctx.calls.managers.at(-1).uid, 'uB')
  ctx.calls.managers.at(-1).d.resolve(['B-league', 'B2'])
  assert.equal(await lcB, true)
  lcAReq.d.resolve(['A-league'])
  assert.equal(await lcA, false)
  assert.deepEqual(ctx.state.leagues, ['B-league', 'B2'])
})

test('切換帳號：A 的重讀進行中讀到訪客（暫時無法確認登入），之後 B 的身分同步照常切換', async () => {
  const { state, calls, controller } = await loggedInAsAdminA()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  calls.bootstrap.at(-1).d.resolve(guestBody())
  assert.equal(await focus, false)
  assert.equal(state.user.userId, 'uA')
  authReq.d.resolve(userBody(['B-league'], 'uB'))
  assert.equal(await auth, true)
  assert.equal(state.user.userId, 'uB')
  assert.deepEqual(state.leagues, ['B-league'])
})

test('訪客被清空後，較晚送出的重讀讀到登入 → 以較新的結果為準（重新顯示登入）', async () => {
  const { state, calls, controller } = await loggedIn()
  state.now += MIN
  const auth = controller.hydrate({ forceRefresh: true })
  const authReq = calls.bootstrap.at(-1)
  const focus = controller.maybeRefresh()
  const focusReq = calls.bootstrap.at(-1)
  authReq.d.resolve(guestBody())
  await auth
  assert.equal(state.user, null)
  focusReq.d.resolve(userBody(['A']))
  assert.equal(await focus, true)
  assert.equal(state.user.userId, U1)
  assert.deepEqual(state.leagues, ['A'])
})

// 審查建議 2：初次 bootstrap 失敗改走 legacy，成功後不要立刻再打 bootstrap
test('初次 bootstrap 失敗、legacy 成功：等 legacy 的聯盟讀完才結束，之後不會立刻重讀', async () => {
  const { state, calls, controller } = setup()
  const p = controller.hydrate()
  calls.bootstrap[0].d.reject(new Error('500'))
  await flush()
  assert.equal(calls.legacy.length, 1)
  calls.legacy[0].d.resolve({ createLeagueDisabled: true, user: { userId: U1, name: 'n', is_admin: true } })
  await flush()
  assert.equal(state.user.userId, U1)
  assert.equal(state.user.isAdmin, true)
  assert.equal(state.createLeagueDisabled, true)
  assert.equal(calls.managers.length, 1)
  let done = false
  p.then(() => { done = true })
  await flush()
  assert.equal(done, false, 'hydrate 要等聯盟讀完')
  calls.managers[0].d.resolve(['L'])
  await p
  assert.deepEqual(state.leagues, ['L'])
  assert.equal(controller.maybeRefresh(), null, '剛讀過聯盟，不會馬上再打 bootstrap')
  assert.equal(calls.bootstrap.length, 1)
})

test('初次 bootstrap 與 legacy 都失敗：清空使用者（原本行為）並記錄錯誤', async () => {
  const { state, calls, controller } = setup()
  const p = controller.hydrate()
  calls.bootstrap[0].d.reject(new Error('500'))
  await flush()
  calls.legacy[0].d.reject(new Error('legacy down'))
  assert.equal(await p, false)
  assert.equal(state.user, null)
  assert.equal(state.errors.length, 1)
})

test('legacy 的聯盟讀取失敗：保留使用者，下一次觸發可重試', async () => {
  const { state, calls, controller } = setup()
  const p = controller.hydrate()
  calls.bootstrap[0].d.reject(new Error('500'))
  await flush()
  calls.legacy[0].d.resolve({ createLeagueDisabled: false, user: { userId: U1, name: 'n' } })
  await flush()
  calls.managers[0].d.reject(new Error('network'))
  assert.equal(await p, false)
  assert.equal(state.user.userId, U1)
  assert.ok(controller.maybeRefresh())
})

test('登出（logout）後之前送出的 auth-changed 回來也不寫回', async () => {
  const { state, calls, controller } = await loggedIn()
  const auth = controller.hydrate({ forceRefresh: true })
  controller.logout()
  calls.bootstrap.at(-1).d.resolve(userBody(['A']))
  assert.equal(await auth, false)
  assert.equal(state.user, null)
  assert.deepEqual(state.leagues, [])
})

test('loadBootstrap 同步丟錯也當作失敗處理', async () => {
  const controller = createNavbarController({
    loadBootstrap: () => { throw new Error('sync') },
    loadLegacy: async () => ({ createLeagueDisabled: false, user: null }),
    loadManagerLeagues: async () => [],
  })
  // hydrate 丟錯會走 legacy；重讀需要使用者，這裡只確認 hydrate 不會讓例外外洩
  assert.equal(await controller.hydrate(), true)
  assert.equal(controller.getUserId(), '')
})

// ── Navbar 接線（靜態檢查：觸發時機與既有事件沒被改掉） ───────────────
const navbar = readFileSync(new URL('../src/components/Navbar.js', import.meta.url), 'utf8')

test('Navbar：切頁、focus、visibilitychange 都會呼叫重讀', () => {
  assert.match(navbar, /useEffect\(\(\) => \{\s*refetchLeaguesIfStale\(\)\s*\}, \[pathname, refetchLeaguesIfStale\]\)/)
  assert.match(navbar, /window\.addEventListener\('focus', onFocus\)/)
  assert.match(navbar, /document\.addEventListener\('visibilitychange', onVisibility\)/)
  assert.match(navbar, /document\.visibilityState === 'visible'/)
})

test('Navbar：接上控制器；auth-changed 強制讀取、leagues-changed 打 managers/leagues、登出作廢請求', () => {
  assert.match(navbar, /loadBootstrap: \(\{ forceRefresh \}\) => getNavbarBootstrap\(\{ forceRefresh \}\)/)
  assert.match(navbar, /loadManagerLeagues: \(uid\) => fetchManagerLeagues\(uid\)/)
  assert.match(navbar, /const handler = \(\) => controllerRef\.current\.hydrate\(\{ forceRefresh: true \}\)\s*window\.addEventListener\('auth-changed', handler\)/)
  assert.match(navbar, /const handler = \(\) => controllerRef\.current\.refreshManagerLeagues\(\)\s*window\.addEventListener\('leagues-changed', handler\)/)
  assert.match(navbar, /controllerRef\.current\.logout\(\)/)
})
