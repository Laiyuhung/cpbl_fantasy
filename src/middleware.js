import { NextResponse } from 'next/server'
import { verifySession, inspectSession, sessionCookieOptions, USER_COOKIE, SESSION_COOKIE } from '@/lib/shared/session'

// 登入身分把關：user_id cookie 必須搭配有效的 session 簽章才算數。
// 簽章不符（手動偽造、或舊版登入留下的 cookie）時，把這兩個 cookie 從請求中拿掉，
// 後面的頁面與 API 就會一律把這個請求視為未登入，並順便清掉瀏覽器上的 cookie。
// 回傳 { response, refresh }：response 非 null＝這個請求要當作訪客；refresh＝有效但該換發（舊格式或簽發超過 7 天）的新 session 值（#131）。
async function enforceSession(request) {
  const userId = request.cookies.get(USER_COOKIE)?.value
  if (!userId) return { response: null, refresh: null }

  const signature = request.cookies.get(SESSION_COOKIE)?.value
  const { state, refresh } = await inspectSession(userId, signature)
  if (state === 'valid') return { response: null, refresh }

  const remaining = request.cookies
    .getAll()
    .filter((c) => c.name !== USER_COOKIE && c.name !== SESSION_COOKIE)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ')

  const headers = new Headers(request.headers)
  if (remaining) headers.set('cookie', remaining)
  else headers.delete('cookie')

  const response = NextResponse.next({ request: { headers } })
  // 資料庫暫時查不到（冷啟動＋資料庫慢）時只是「這次請求當作未登入」，不能刪掉瀏覽器上的 cookie，否則使用者會被登出
  if (state === 'invalid') {
    response.cookies.delete(USER_COOKIE)
    response.cookies.delete(SESSION_COOKIE)
  }
  return { response, refresh: null }
}

// ── 維護模式 ─────────────────────────────────────────────────────────────
// system_settings.under_maintenance 為 true 時：只有網站管理員（admin 資料表裡的人）能使用網站，
// 其他人的頁面請求導向 /maintenance、API 請求回 503。登入頁與登入 API 保持開放，管理員才進得來。
// 旗標與管理員身分都用 service role 直接問資料庫，並在記憶體短暫快取，避免每個請求都查。
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const MAINT_ALLOWED_PAGES = new Set(['/maintenance', '/login'])
// /api/cron/cpbl-ingest：排程用，自己用 CPBL_INGEST_SECRET 把關；維護期間也要能繼續抓比賽數據
const MAINT_ALLOWED_API = new Set(['/api/login', '/api/logout', '/api/username', '/api/announcements', '/api/health', '/api/cron/cpbl-ingest', '/api/cron/notify-push'])
// 維護旗標快取 30 秒（原本 5 秒）：每個請求（頁面與 API）都會經過這裡，Workers 上每個 isolate 各一份，
// 5 秒等於持續的背景資料庫查詢。代價是開關維護模式後最多 30 秒才在各處生效。
const MAINT_CACHE_MS = 30_000
let maintCache = { at: 0, on: false }
const adminCache = new Map()

async function restGet(pathAndQuery) {
  return fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(3000), // 每個請求都會經過這裡：資料庫慢時 3 秒就放棄，沿用上一次的結果
  })
}

// 本機開發專用：.env.local 設 MAINTENANCE_BYPASS=1，本機就不受維護模式影響（資料庫旗標不變，正式站照常維護）。
// 只在 NODE_ENV 不是 production 時生效，所以部署到 Vercel 的版本即使誤設也不會略過。
const MAINT_BYPASS = process.env.NODE_ENV !== 'production' && process.env.MAINTENANCE_BYPASS === '1'

async function isUnderMaintenance() {
  if (MAINT_BYPASS) return false
  if (!SUPABASE_URL || !SERVICE_KEY) return false
  if (Date.now() - maintCache.at < MAINT_CACHE_MS) return maintCache.on
  try {
    const res = await restGet('system_settings?key=eq.under_maintenance&select=value_bool')
    if (res.ok) {
      const rows = await res.json()
      maintCache = { at: Date.now(), on: rows?.[0]?.value_bool === true }
    } else {
      maintCache = { at: Date.now(), on: maintCache.on } // 查不到就維持上一次的狀態（不要因為暫時錯誤改變行為）
    }
  } catch {
    maintCache = { at: Date.now(), on: maintCache.on }
  }
  return maintCache.on
}

async function isAdminUser(userId) {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return false
  const cached = adminCache.get(userId)
  if (cached && Date.now() - cached.at < 60000) return cached.isAdmin
  let isAdmin = false
  try {
    const res = await restGet(`admin?manager_id=eq.${userId}&select=manager_id`)
    if (!res.ok) throw new Error(`admin lookup ${res.status}`)
    isAdmin = (await res.json()).length > 0
  } catch {
    // 逾時／出錯：不可快取成「不是管理員」，否則真正的管理員會在維護模式被擋一分鐘。
    // 沿用上一次已知結果（沒有就當作不是），只記 2 秒後重查。
    const prev = adminCache.get(userId)
    adminCache.set(userId, { at: Date.now() - 58000, isAdmin: prev ? prev.isAdmin : false })
    return prev ? prev.isAdmin : false
  }
  adminCache.set(userId, { at: Date.now(), isAdmin })
  return isAdmin
}

async function maintenanceGate(request, treatAsGuest = false) {
  const { pathname } = request.nextUrl
  // /api/cron/cpbl-*（抓取與診斷）：都用 CPBL_INGEST_SECRET 把關，維護期間也放行
  if (MAINT_ALLOWED_PAGES.has(pathname) || MAINT_ALLOWED_API.has(pathname) || pathname.startsWith('/api/cron/cpbl-')) return null
  if (!(await isUnderMaintenance())) return null

  const userId = request.cookies.get(USER_COOKIE)?.value
  const signature = request.cookies.get(SESSION_COOKIE)?.value
  if (!treatAsGuest && userId && (await verifySession(userId, signature)) && (await isAdminUser(userId))) return null

  if (pathname.startsWith('/api')) {
    return NextResponse.json({ success: false, error: '系統維護中，請稍後再試', maintenance: true }, { status: 503 })
  }
  const url = request.nextUrl.clone()
  url.pathname = '/maintenance'
  url.search = ''
  return NextResponse.redirect(url)
}

export async function middleware(request) {
  const { response: sessionResponse, refresh } = await enforceSession(request)

  // session 簽章不符（偽造或過期的 cookie）的請求，當作訪客處理 —— 維護模式也要擋，不能因此繞過
  const blocked = await maintenanceGate(request, Boolean(sessionResponse))
  if (blocked) {
    // 只有「確定無效」才清 cookie（enforceSession 已在 sessionResponse 上標成刪除）；查不到（unavailable）時保留
    if (sessionResponse && sessionResponse.cookies.get(USER_COOKIE)?.value === '') {
      blocked.cookies.delete(USER_COOKIE)
      blocked.cookies.delete(SESSION_COOKIE)
    }
    return blocked
  }

  const response = sessionResponse ?? NextResponse.next()
  if (refresh) {
    // 滑動換發：常用的人不會被登出（user_id cookie 一起延長，兩個 cookie 的期限要一致）
    response.cookies.set(SESSION_COOKIE, refresh, sessionCookieOptions({ httpOnly: true }))
    response.cookies.set(USER_COOKIE, request.cookies.get(USER_COOKIE).value, sessionCookieOptions({ httpOnly: false }))
  }
  return response
}

export const config = {
  // 所有頁面與 API 都要經過 session 檢查；跳過 Next.js 的靜態資源與球員照片（/photo/）。
  // 照片隱私：網站已不再顯示球員照片（頭像改用球衣／球隊色，見 components/PlayerAvatar.js），所以不需要在這裡攔截照片請求。
  matcher: ['/((?!_next/static|_next/image|favicon.ico|photo/|sw.js|manifest.webmanifest|robots\\.txt$|icons/).*)'],
}
