// 側欄聯盟清單重讀的瀏覽器測試（playwright）。
// 驗證：站內切頁（點 Link）、視窗 focus、visibilitychange 後側欄會反映最新的聯盟清單；30 秒內連續切頁只打一次 API；
// 讀取失敗保留舊清單；目前所在的聯盟被刪除時側欄立刻拿掉；leagues-changed 仍走 /api/managers/leagues。
//
// 只連「本機」的 next dev：所有 /api/** 都在瀏覽器端攔截、由這支腳本回假資料，不會有任何請求到資料庫或正式站。
//
//   # 另開一個終端機，用假的環境變數啟動本機開發伺服器（不需要真的資料庫）
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=x SUPABASE_SERVICE_ROLE_KEY=x \
//     SESSION_SECRET=x NEXT_PUBLIC_BASE_URL=http://127.0.0.1:3107 npx next dev -p 3107 -H 127.0.0.1
//   npm run test:navbar-refresh -- http://127.0.0.1:3107
//
// 結束代碼：全部通過 0；有失敗 1；參數錯誤 2。
import { chromium } from 'playwright'

const base = (process.argv[2] || 'http://127.0.0.1:3107').replace(/\/+$/, '')
let host
try { host = new URL(base).hostname } catch { host = '' }
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
  console.error('只允許本機網址，例如：npm run test:navbar-refresh -- http://127.0.0.1:3107')
  process.exit(2)
}

const USER_ID = '00000000-0000-4000-8000-000000000001'
const L = (id, name, status = 'in season') => ({ league_id: id, league_name: name, status, season_year: 2027, role: 'Manager' })
const A = L('aaaaaaaa-0000-4000-8000-00000000000a', '測試聯盟甲')
const B = L('bbbbbbbb-0000-4000-8000-00000000000b', '測試聯盟乙')
const C = L('cccccccc-0000-4000-8000-00000000000c', '測試聯盟丙')

// 「伺服器」目前的狀態：測試改這裡來模擬聯盟被刪除／新增
const server = { leagues: [A, B], bootstrapFails: false }
const hits = { bootstrap: 0, managersLeagues: 0 }

const bootstrapBody = () => ({
  success: true,
  apiIntegrationBeta: true,
  createLeagueDisabled: false,
  isGuest: false,
  user: { userId: USER_ID, name: '測試玩家', is_admin: false, must_change_password: false, email_verified: true },
  leagues: server.leagues,
})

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
  // 前端用 user_id cookie 判斷有沒有登入（guard.js）；沒有真的 session，所以把伺服器刪 cookie 的 Set-Cookie 拿掉
  await context.addCookies([{ name: 'user_id', value: USER_ID, url: base }])

  await context.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== new URL(base).origin) return route.abort() // 不連外
    if (url.pathname === '/api/navbar/bootstrap') {
      hits.bootstrap++
      if (server.bootstrapFails) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: '測試用錯誤' }) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bootstrapBody()) })
    }
    if (url.pathname === '/api/managers/leagues') {
      hits.managersLeagues++
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, leagues: server.leagues }) })
    }
    if (url.pathname === '/api/username') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, ...bootstrapBody().user }) })
    }
    if (url.pathname.startsWith('/api/')) {
      // 其他 API 一律回空的成功結果（只為了讓頁面能顯示，不測它們）
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) })
    }
    if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/_next/webpack-hmr')) return route.continue()
    const response = await route.fetch()
    const headers = { ...response.headers() }
    delete headers['set-cookie']
    return route.fulfill({ response, headers })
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

  await context.close()
} finally {
  await browser.close()
}

console.log(failed === 0 ? `\n全部 ${passed} 項通過` : `\n${failed} 項失敗（共 ${passed + failed} 項）`)
process.exit(failed === 0 ? 0 : 1)
