// 側欄聯盟清單重讀的瀏覽器測試（playwright）。
// 驗證：站內切頁（點 Link）、視窗 focus、visibilitychange 後側欄會反映最新的聯盟清單；30 秒內連續切頁只打一次 API；
// 讀取失敗保留舊清單；目前所在的聯盟被刪除時側欄立刻拿掉；leagues-changed 仍走 /api/managers/leagues；
// 不同來源（auth-changed、leagues-changed、重讀）的請求交錯時，較早送出、較晚回來的回應不會蓋掉較新的結果；
// 初次 bootstrap 失敗改走舊 API 時不會馬上又打一次 bootstrap；
// 切換帳號（A → B）時，舊帳號的 leagues-changed（伺服器回 403）不會讓側欄卡在 A；
// 較舊的訪客回應不會清掉較新、已確認登入的結果；走 legacy 備援換帳號時不會顯示舊帳號的聯盟。
//
// 只連「本機」的 next dev：所有 /api/** 都在瀏覽器端攔截、由這支腳本回假資料，不會有任何請求到資料庫或正式站。
//
//   # 另開一個終端機，用假的環境變數啟動本機開發伺服器（不需要真的資料庫）
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=x SUPABASE_SERVICE_ROLE_KEY=x \
//     SESSION_SECRET=x NEXT_PUBLIC_BASE_URL=http://127.0.0.1:3107 npx next dev -p 3107 -H 127.0.0.1
//   npm run test:navbar-refresh -- http://127.0.0.1:3107
//
// 第 17～19 段（#563／#564）：/api/username 的請求次數——同帳號有效快取命中（0 次）、無快取（1 次）、換帳號要重新確認（1 次），
// 以及 A 的舊回應晚於 cookie 切到 B 時不會讓 B 顯示 A 的姓名與管理員標示。
//
// 結束代碼：全部通過 0；有失敗 1；參數錯誤 2。
import { chromium, request as pwRequest } from 'playwright'

const base = (process.argv[2] || 'http://127.0.0.1:3107').replace(/\/+$/, '')
let host
try { host = new URL(base).hostname } catch { host = '' }
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
  console.error('只允許本機網址，例如：npm run test:navbar-refresh -- http://127.0.0.1:3107')
  process.exit(2)
}

const USER_ID = '00000000-0000-4000-8000-000000000001'
const USER_B_ID = '00000000-0000-4000-8000-000000000002'
const L = (id, name, status = 'in season') => ({ league_id: id, league_name: name, status, season_year: 2027, role: 'Manager' })
const A = L('aaaaaaaa-0000-4000-8000-00000000000a', '測試聯盟甲')
const B = L('bbbbbbbb-0000-4000-8000-00000000000b', '測試聯盟乙')
const C = L('cccccccc-0000-4000-8000-00000000000c', '測試聯盟丙')

// 「伺服器」目前的狀態：測試改這裡來模擬聯盟被刪除／新增、登出
// userId：目前伺服器端的登入者；/api/managers/leagues 帶的 user_id 不是本人就回 403（和 requireSelf 一樣）
const server = { leagues: [A, B], bootstrapFails: false, guest: false, userId: USER_ID, isAdmin: false }

// 扣住下一個某路徑的請求：回應內容在「請求送達時」就決定（模擬舊資料），等測試放行才回給瀏覽器
const holds = []
// abort：放行時改成讓請求網路失敗（模擬斷線）
function holdNext(pathname, { abort = false } = {}) {
  let release
  const released = new Promise((r) => { release = r })
  const hold = { pathname, taken: false, released, release, arrived: null, abort }
  hold.arrivedPromise = new Promise((r) => { hold.arrived = r })
  holds.push(hold)
  return hold
}
// 等被扣住的請求送達；預期的請求沒送出時（例如產品程式退步）15 秒後明確失敗，不會一直卡住
let currentStep = ''
async function waitArrived(hold, timeoutMs = 15000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`等不到 ${hold.pathname} 的請求（步驟：${currentStep}；bootstrap=${hits.bootstrap} managersLeagues=${hits.managersLeagues}）`)), timeoutMs)
  })
  try { await Promise.race([hold.arrivedPromise, timeout]) } finally { clearTimeout(timer) }
}
function takeHold(pathname) {
  const hold = holds.find((h) => h.pathname === pathname && !h.taken)
  if (hold) { hold.taken = true; hold.arrived() }
  return hold
}
const hits = { bootstrap: 0, managersLeagues: 0, username: 0, aborted: 0 }

const NAMES = { [USER_ID]: '測試玩家', [USER_B_ID]: '測試玩家乙' }
const currentUser = () => ({ userId: server.userId, name: NAMES[server.userId], is_admin: server.isAdmin, must_change_password: false, email_verified: true })
const bootstrapBody = () => (server.guest
  ? { success: true, apiIntegrationBeta: true, createLeagueDisabled: false, isGuest: true, user: null, leagues: [] }
  : { success: true, apiIntegrationBeta: true, createLeagueDisabled: false, isGuest: false, user: currentUser(), leagues: server.leagues })

let failed = 0
let passed = 0
function check(name, ok, detail = '') {
  if (ok) passed++
  else failed++
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `  (${detail})` : ''}`)
}

// channel 'chromium'：用完整版 Chromium 的新版 headless（只裝了 npx playwright install chromium 也能跑）
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  // 前端用 user_id cookie 判斷有沒有登入（guard.js）；沒有真的 session，middleware 會回 Set-Cookie 把它刪掉。
  // route.fetch() 會讓回應的 Set-Cookie 直接進瀏覽器的 cookie，事後刪標頭來不及，所以頁面請求改用另一個獨立的
  // APIRequestContext（自己的 cookie 儲存）轉發，回給瀏覽器前再拿掉 Set-Cookie。
  await context.addCookies([{ name: 'user_id', value: USER_ID, url: base }])
  const pageFetcher = await pwRequest.newContext()

  await context.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== new URL(base).origin) return route.abort() // 不連外
    if (url.pathname === '/api/navbar/bootstrap') {
      hits.bootstrap++
      const fails = server.bootstrapFails
      const body = JSON.stringify(fails ? { success: false, error: '測試用錯誤' } : bootstrapBody())
      const hold = takeHold(url.pathname)
      if (hold) await hold.released
      return route.fulfill({ status: fails ? 500 : 200, contentType: 'application/json', body })
    }
    if (url.pathname === '/api/managers/leagues') {
      hits.managersLeagues++
      let requestedId = ''
      try { requestedId = JSON.parse(req.postData() || '{}').user_id || '' } catch { requestedId = '' }
      const forbidden = requestedId && requestedId !== server.userId
      hits.managersForbidden = (hits.managersForbidden || 0) + (forbidden ? 1 : 0)
      const body = JSON.stringify(forbidden ? { success: false, error: '只能查詢自己的資料' } : { success: true, leagues: server.leagues })
      const hold = takeHold(url.pathname)
      if (hold) await hold.released
      if (hold?.abort) { hits.aborted++; return route.abort('failed') }
      return route.fulfill({ status: forbidden ? 403 : 200, contentType: 'application/json', body })
    }
    if (url.pathname === '/api/username') {
      hits.username++
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, ...currentUser() }) })
    }
    if (url.pathname.startsWith('/api/')) {
      // 其他 API 一律回空的成功結果（只為了讓頁面能顯示，不測它們）
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) })
    }
    if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/_next/webpack-hmr')) return route.continue()
    const reqHeaders = Object.fromEntries(Object.entries(await req.allHeaders()).filter(([k]) => !k.startsWith(':') && k !== 'host' && k !== 'content-length'))
    const response = await pageFetcher.fetch(req.url(), {
      method: req.method(),
      headers: reqHeaders,
      data: req.postDataBuffer() ?? undefined,
      maxRedirects: 0,
      failOnStatusCode: false,
    })
    // body() 已解壓縮：拿掉和原始傳輸有關的標頭，瀏覽器才不會再解一次
    const headers = { ...response.headers() }
    for (const k of ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding']) delete headers[k]
    return route.fulfill({ status: response.status(), headers, body: await response.body() })
  })

  const page = await context.newPage()
  page.on('pageerror', (err) => console.log('  [pageerror]', err.message.split('\n')[0]))
  // 控制頁面的時間（Date.now／計時器），不必真的等 30 秒
  await page.clock.install()

  const sidebar = page.locator('aside.sidebar-aside')
  const has = (league) => sidebar.getByText(league.league_name, { exact: true }).count().then((n) => n > 0)
  const waitFor = async (fn, timeout = 15000) => {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (await fn()) return true
      await new Promise((r) => setTimeout(r, 100))
    }
    return false
  }
  const settle = () => new Promise((r) => setTimeout(r, 800))
  const clickNav = async (testId, path) => {
    await sidebar.getByTestId(testId).click()
    await page.waitForURL((u) => u.pathname === path, { timeout: 60000 })
    await settle()
  }

  // 1. 初次載入（整頁）：讀一次 bootstrap，側欄顯示甲、乙
  await page.goto(`${base}/guide`, { waitUntil: 'load', timeout: 120000 })
  check('初次載入顯示聯盟甲、乙', await waitFor(async () => (await has(A)) && (await has(B))))
  await settle()
  check('初次載入只打一次 bootstrap', hits.bootstrap === 1, `bootstrap=${hits.bootstrap}`)

  // 2. 聯盟甲被刪除；30 秒內站內切頁：不打 API，側欄維持舊清單
  server.leagues = [B]
  const before30 = hits.bootstrap
  await clickNav('nav-rating', '/rating')
  await clickNav('nav-history', '/history')
  await clickNav('nav-guide', '/guide')
  await clickNav('nav-rating', '/rating')
  check('30 秒內連續切頁 4 次不打 API', hits.bootstrap === before30, `bootstrap=${hits.bootstrap}`)
  check('30 秒內側欄仍是舊清單（甲還在）', await has(A))

  // 3. 過了 30 秒後站內切頁：打一次 API，甲消失
  await page.clock.fastForward(31_000)
  await clickNav('nav-history', '/history')
  check('滿 30 秒後點 Link 切頁：側欄拿掉甲', await waitFor(async () => !(await has(A)) && (await has(B))))
  check('滿 30 秒後切頁只打一次 bootstrap', hits.bootstrap === before30 + 1, `bootstrap=${hits.bootstrap}`)
  // 接著 30 秒內的連續切頁只算那一次
  await clickNav('nav-guide', '/guide')
  await clickNav('nav-rating', '/rating')
  check('之後 30 秒內再切頁不再打 API', hits.bootstrap === before30 + 1, `bootstrap=${hits.bootstrap}`)

  // 4. 視窗 focus：乙也被刪除 → 清單變空
  server.leagues = []
  await page.clock.fastForward(31_000)
  const beforeFocus = hits.bootstrap
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('視窗 focus 後側欄更新為沒有聯盟', await waitFor(() => sidebar.getByText('還沒有加入任何聯盟').count().then((n) => n > 0)))
  check('focus 只打一次 bootstrap', hits.bootstrap === beforeFocus + 1, `bootstrap=${hits.bootstrap}`)

  // 5. visibilitychange：變成 hidden 不讀；變回 visible 才讀（同時發 focus 也只讀一次）
  server.leagues = [C]
  await page.clock.fastForward(31_000)
  const beforeVis = hits.bootstrap
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await settle()
  check('分頁變成 hidden 時不重讀', hits.bootstrap === beforeVis, `bootstrap=${hits.bootstrap}`)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  check('分頁切回來（visible）後側欄出現丙', await waitFor(() => has(C)))
  await settle()
  check('visibilitychange＋focus 同時發生只打一次 bootstrap', hits.bootstrap === beforeVis + 1, `bootstrap=${hits.bootstrap}`)

  // 6. 讀取失敗：保留舊清單，下一次觸發就重試
  server.leagues = []
  server.bootstrapFails = true
  await page.clock.fastForward(31_000)
  const beforeFail = hits.bootstrap
  await clickNav('nav-history', '/history')
  check('讀取失敗時有打 API', hits.bootstrap === beforeFail + 1, `bootstrap=${hits.bootstrap}`)
  check('讀取失敗時側欄保留舊清單（丙還在）', await has(C))
  server.bootstrapFails = false
  await clickNav('nav-guide', '/guide')
  check('失敗後下一次切頁馬上重試並更新', await waitFor(() => sidebar.getByText('還沒有加入任何聯盟').count().then((n) => n > 0)))
  check('重試只多打一次', hits.bootstrap === beforeFail + 2, `bootstrap=${hits.bootstrap}`)

  // 7. 目前所在的聯盟被刪除：側欄立刻拿掉
  server.leagues = [A, B]
  await page.clock.fastForward(31_000)
  await page.goto(`${base}/league/${A.league_id}`, { waitUntil: 'load', timeout: 120000 })
  check('在聯盟甲的頁面，側欄顯示甲', await waitFor(() => has(A)))
  server.leagues = [B]
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('聯盟甲被刪除後，側欄立刻拿掉目前所在的甲', await waitFor(async () => !(await has(A)) && (await has(B))))

  // 8. leagues-changed 既有行為不變：走 /api/managers/leagues，不受 30 秒下限影響
  server.leagues = [B, C]
  const beforeMl = hits.managersLeagues
  await page.evaluate(() => window.dispatchEvent(new Event('leagues-changed')))
  check('leagues-changed 仍打 /api/managers/leagues 並更新', await waitFor(() => has(C)) && hits.managersLeagues === beforeMl + 1, `managersLeagues=${hits.managersLeagues}`)

  currentStep = '9'
  // 9. 交錯：舊的 auth-changed 比新的 focus 重讀晚回來 → 保留 focus 的新資料
  server.leagues = [A]
  let hold = holdNext('/api/navbar/bootstrap')
  await page.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  await waitArrived(hold)
  server.leagues = [B]
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('交錯：focus 的新資料先寫入（乙）', await waitFor(async () => (await has(B)) && !(await has(A))))
  hold.release()
  await settle()
  check('交錯：舊 auth-changed（甲）晚回來不覆蓋', (await has(B)) && !(await has(A)))

  currentStep = '10'
  // 10. 交錯：舊的 auth-changed（仍登入）比新的 auth-changed（已登出）晚回來 → 維持登出
  server.leagues = [A]
  hold = holdNext('/api/navbar/bootstrap')
  await page.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  await waitArrived(hold)
  server.guest = true
  await page.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  const loggedOut = () => sidebar.getByText('我的聯盟', { exact: true }).count().then((n) => n === 0)
  check('交錯：新的 auth-changed（訪客）先清空側欄', await waitFor(loggedOut))
  hold.release()
  await settle()
  check('交錯：舊 auth-changed（登入）晚回來不把聯盟寫回', (await loggedOut()) && !(await has(A)))
  server.guest = false
  await page.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  check('重新登入後側欄恢復（甲）', await waitFor(() => has(A)))

  currentStep = '11'
  // 11. 交錯：舊的 leagues-changed 比新的 auth-changed 晚回來 → 保留 auth-changed 的新資料
  server.leagues = [A]
  hold = holdNext('/api/managers/leagues')
  await page.evaluate(() => window.dispatchEvent(new Event('leagues-changed')))
  await waitArrived(hold)
  server.leagues = [B]
  await page.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  check('交錯：auth-changed 的新資料先寫入（乙）', await waitFor(async () => (await has(B)) && !(await has(A))))
  hold.release()
  await settle()
  check('交錯：舊 leagues-changed（甲）晚回來不覆蓋', (await has(B)) && !(await has(A)))

  currentStep = '12'
  // 12. 交錯：focus 重讀進行中，leagues-changed 先寫入 → 舊重讀晚 10 秒回來不延後下一次重讀
  await page.clock.fastForward(31_000)
  server.leagues = [A]
  hold = holdNext('/api/navbar/bootstrap')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await waitArrived(hold)
  server.leagues = [C]
  await page.evaluate(() => window.dispatchEvent(new Event('leagues-changed')))
  check('交錯：leagues-changed 先寫入（丙）', await waitFor(() => has(C)))
  await page.clock.fastForward(10_000)
  hold.release()
  await settle()
  check('交錯：被取代的 focus 重讀（甲）晚回來不覆蓋', (await has(C)) && !(await has(A)))
  await page.clock.fastForward(21_500) // 距離 leagues-changed 寫入已 31.5 秒
  const beforeLate = hits.bootstrap
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await settle()
  check('交錯：距離真正寫入 31 秒後 focus 會重讀（舊請求沒有延後時間）', hits.bootstrap === beforeLate + 1, `bootstrap 新增=${hits.bootstrap - beforeLate}`)

  // 13. 初次 bootstrap 失敗改走舊 API：只打一次 bootstrap、一次 managers/leagues，側欄仍顯示聯盟
  server.leagues = [A, C]
  server.bootstrapFails = true
  const page2 = await context.newPage()
  await page2.clock.install()
  const sidebar2 = page2.locator('aside.sidebar-aside')
  const b0 = hits.bootstrap
  const m0 = hits.managersLeagues
  await page2.goto(`${base}/guide`, { waitUntil: 'load', timeout: 120000 })
  check('bootstrap 失敗時改用舊 API 顯示聯盟', await waitFor(async () => (await sidebar2.getByText(A.league_name, { exact: true }).count()) > 0 && (await sidebar2.getByText(C.league_name, { exact: true }).count()) > 0))
  await settle()
  check('bootstrap 失敗時不會馬上再打一次 bootstrap', hits.bootstrap === b0 + 1 && hits.managersLeagues === m0 + 1, `bootstrap=${hits.bootstrap - b0} managersLeagues=${hits.managersLeagues - m0}`)
  server.bootstrapFails = false
  await page2.close()

  // 14. 切換帳號 A（管理員）→ B（一般玩家）：B 的身分同步回來前，A 的 leagues-changed 先回 403（被轉成空陣列）
  currentStep = '14'
  await page.close() // 前面的分頁不再使用：關掉，避免它的請求被這一段的扣住機制拿走
  const page3 = await context.newPage()
  await page3.clock.install()
  const sidebar3 = page3.locator('aside.sidebar-aside')
  const has3 = (text) => sidebar3.getByText(text, { exact: true }).count().then((n) => n > 0)
  server.userId = USER_ID
  server.isAdmin = true
  server.leagues = [A]
  await page3.goto(`${base}/guide`, { waitUntil: 'load', timeout: 120000 })
  check('切換帳號前：側欄顯示 A（網站管理員）與聯盟甲', await waitFor(async () => (await has3('測試玩家')) && (await has3('網站管理員')) && (await has3(A.league_name))))
  await context.addCookies([{ name: 'user_id', value: USER_B_ID, url: base }])
  server.userId = USER_B_ID
  server.isAdmin = false
  server.leagues = [B]
  hold = holdNext('/api/navbar/bootstrap')
  await page3.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  await waitArrived(hold)
  const forbidden0 = hits.managersForbidden || 0
  await page3.evaluate(() => window.dispatchEvent(new Event('leagues-changed')))
  await waitFor(async () => (hits.managersForbidden || 0) > forbidden0)
  await settle()
  check('切換帳號：A 的 leagues-changed 仍用 A 的 user_id，伺服器回 403', (hits.managersForbidden || 0) === forbidden0 + 1, `403 次數=${(hits.managersForbidden || 0) - forbidden0}`)
  hold.release()
  check('切換帳號：B 的身分同步晚回來仍寫入（顯示 B、一般玩家、聯盟乙）', await waitFor(async () => (await has3('測試玩家乙')) && (await has3('玩家')) && !(await has3('網站管理員')) && (await has3(B.league_name)) && !(await has3(A.league_name))))
  await page3.clock.fastForward(31_000)
  server.leagues = [B, C]
  await page3.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('切換帳號後 focus 以 B 的身分更新（出現聯盟丙）', await waitFor(() => has3(C.league_name)))

  // 15. 交錯：舊的 auth-changed 回訪客，較新的 focus 已讀到登入 → 舊訪客回應不清空，之後照常重讀
  currentStep = '15'
  server.guest = true
  hold = holdNext('/api/navbar/bootstrap')
  await page3.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  await waitArrived(hold)
  server.guest = false
  server.leagues = [B]
  await page3.clock.fastForward(31_000)
  await page3.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('交錯：較新的 focus 讀到登入（只剩乙）', await waitFor(async () => (await has3(B.league_name)) && !(await has3(C.league_name))))
  hold.release()
  await settle()
  check('交錯：舊 auth-changed（訪客）晚回來不清空側欄', (await has3('測試玩家乙')) && (await has3(B.league_name)))
  await page3.clock.fastForward(31_000)
  server.leagues = [B, C]
  const before15 = hits.bootstrap
  await page3.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('交錯：之後 31 秒 focus 仍會重讀並更新（出現丙）', await waitFor(() => has3(C.league_name)) && hits.bootstrap === before15 + 1, `bootstrap 新增=${hits.bootstrap - before15}`)

  // 16. 走 legacy 備援換帳號 B → A：等 A 的聯盟時不顯示 B 的；A 的聯盟請求斷線也不顯示 B 的；下一次 focus 馬上重試
  currentStep = '16'
  await context.addCookies([{ name: 'user_id', value: USER_ID, url: base }])
  server.userId = USER_ID
  server.isAdmin = false
  server.leagues = [A]
  server.bootstrapFails = true
  const username16 = hits.username
  const aborted16 = hits.aborted
  hold = holdNext('/api/managers/leagues', { abort: true })
  await page3.evaluate(() => window.dispatchEvent(new Event('auth-changed')))
  await waitArrived(hold)
  // A 在伺服器端已被降權：姓名、一般玩家標示、管理員標示、聯盟清單每個階段都要檢查，不能只看最後恢復的狀態（#564）
  const asDemotedA = async () => (await has3('測試玩家')) && !(await has3('測試玩家乙')) && (await has3('玩家')) && !(await has3('網站管理員'))
  const noB = async () => !(await has3(B.league_name)) && !(await has3(C.league_name))
  check('legacy 換帳號：等 A 的聯盟時顯示 A、一般玩家、沒有管理員標示，B 的聯盟已清空', await waitFor(async () => (await asDemotedA()) && (await noB())))
  check('legacy 換帳號：切回 A 要重新確認身分（/api/username 多打 1 次，沒有沿用舊的管理員快取）', hits.username === username16 + 1, `username 新增=${hits.username - username16}`)
  hold.release()
  await settle()
  check('legacy 換帳號：A 的聯盟請求確實發生預期的網路中斷', hits.aborted === aborted16 + 1, `中斷次數=${hits.aborted - aborted16}`)
  check('legacy 換帳號：聯盟請求斷線後仍是 A、一般玩家、沒有管理員標示，也不顯示 B 的聯盟', (await asDemotedA()) && (await noB()))
  server.bootstrapFails = false
  const before16 = hits.bootstrap
  await page3.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('legacy 換帳號：下一次 focus 馬上重試並顯示 A 的聯盟', await waitFor(() => has3(A.league_name)) && hits.bootstrap === before16 + 1, `bootstrap 新增=${hits.bootstrap - before16}`)
  check('legacy 換帳號：focus 恢復後仍是 A、一般玩家、沒有管理員標示', await asDemotedA())

  // 17. /api/username 請求次數：同帳號有效快取命中不重打（#564）
  currentStep = '17'
  server.userId = USER_ID
  server.isAdmin = true
  server.leagues = [A]
  await page3.evaluate(() => window.dispatchEvent(new Event('auth-changed'))) // bootstrap 成功：填進 A 的快取（管理員）
  check('快取案例準備：A 升回管理員，側欄顯示管理員標示', await waitFor(() => has3('網站管理員')))
  server.bootstrapFails = true
  const username17 = hits.username
  await page3.evaluate(() => window.dispatchEvent(new Event('auth-changed'))) // 同帳號走 legacy：命中有效快取
  await settle()
  check('同帳號有效快取命中：legacy 不再打 /api/username', hits.username === username17 && (await has3('測試玩家')) && (await has3('網站管理員')), `username 新增=${hits.username - username17}`)
  server.bootstrapFails = false

  // 18. 沒有快取（全新分頁，sessionStorage 是空的）＋ bootstrap 失敗走 legacy：要打 1 次 /api/username
  currentStep = '18'
  server.bootstrapFails = true
  // 注意：不要對 page4 再 clock.install()——page.clock 是整個 context 共用的，重裝會把 page3 已快轉過的時間倒回去
  const page4 = await context.newPage()
  const has4 = (text) => page4.locator('aside.sidebar-aside').getByText(text, { exact: true }).count().then((n) => n > 0)
  const username18 = hits.username
  await page4.goto(`${base}/guide`, { waitUntil: 'load', timeout: 120000 })
  check('無快取走 legacy：顯示 A 與管理員標示', await waitFor(async () => (await has4('測試玩家')) && (await has4('網站管理員'))))
  await settle()
  check('無快取走 legacy：/api/username 只打 1 次', hits.username === username18 + 1, `username 新增=${hits.username - username18}`)
  server.bootstrapFails = false
  await page4.close()

  // 19. #563：A 的 bootstrap 舊回應比 cookie 切到 B 晚回來；B 的 bootstrap 失敗走 legacy，不能顯示 A 的姓名、管理員標示、聯盟
  currentStep = '19'
  server.userId = USER_ID
  server.isAdmin = true
  server.leagues = [A]
  await page3.clock.fastForward(31_000)
  hold = holdNext('/api/navbar/bootstrap') // 回應內容在送達時就決定：A、管理員、聯盟甲
  await page3.evaluate(() => window.dispatchEvent(new Event('focus')))
  await waitArrived(hold)
  await context.addCookies([{ name: 'user_id', value: USER_B_ID, url: base }]) // 放行之前，cookie 與伺服器都切到 B
  server.userId = USER_B_ID
  server.isAdmin = false
  server.leagues = [B]
  hold.release()
  await settle()
  server.bootstrapFails = true
  const username19 = hits.username
  await page3.evaluate(() => window.dispatchEvent(new Event('auth-changed'))) // B 的 bootstrap 失敗 → legacy
  const asB = async () => (await has3('測試玩家乙')) && !(await has3('測試玩家')) && (await has3('玩家')) && !(await has3('網站管理員'))
  check('#563：B 走 legacy 顯示 B 的姓名、一般玩家、聯盟乙，沒有 A 的姓名、管理員標示與聯盟甲', await waitFor(async () => (await asB()) && (await has3(B.league_name)) && !(await has3(A.league_name))))
  await settle()
  check('#563：B 沒有被 A 的舊回應填進快取（/api/username 為 1 次，不是 0 次）', hits.username === username19 + 1, `username 新增=${hits.username - username19}`)
  check('#563：最後仍是 B（沒有被 A 的資料蓋掉）', (await asB()) && (await has3(B.league_name)) && !(await has3(A.league_name)))
  server.bootstrapFails = false
  await page3.close()
  await context.addCookies([{ name: 'user_id', value: USER_ID, url: base }])
  server.userId = USER_ID
  server.isAdmin = false

  await pageFetcher.dispose()
  await context.close()
} finally {
  await browser.close()
}

console.log(failed === 0 ? `\n全部 ${passed} 項通過` : `\n${failed} 項失敗（共 ${passed + failed} 項）`)
process.exit(failed === 0 ? 0 : 1)
