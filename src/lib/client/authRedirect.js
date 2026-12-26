// 登入相關的導頁規則（前端）：哪些頁面不用登入、登入失效（API 回 401）時怎麼導去登入頁。
// guard.js 用 isPublicPath 判斷要不要擋；apiFetch 的集中 401 處理用 createUnauthorizedHandler。
import { isLoggedIn } from '@/lib/client/currentUser'

// 不用登入就能看的頁面
const PUBLIC_PAGES = new Set([
  '/home',
  '/login',
  '/register',
  '/forgot-password',
  '/verify-email',
  '/reset-password',
  '/unlock-login',
  '/maintenance',
  '/notifications/guide',
  '/guide', // 使用教學：目錄頁與各章節（/guide/<slug>）都不用登入
])

export function isPublicPath(pathname) {
  return PUBLIC_PAGES.has(pathname) || /^\/guide\/[^/]+$/.test(pathname || '') || /^\/league\/[^/]+\/join$/.test(pathname || '')
}

/** 登入頁網址，登入後回到 path（登入頁自己會檢查只接受站內路徑） */
export function loginRedirectUrl(path) {
  return path && path !== '/' ? `/login?redirect=${encodeURIComponent(path)}` : '/login'
}

/**
 * 建立「API 回 401」的集中處理（給 apiFetch 的 setUnauthorizedHandler）。
 * 只有 session 真的失效才導去登入頁：middleware 判定簽章無效時會清掉 user_id cookie，
 * 所以 cookie 還在（例如資料庫暫時查不到、或只是這支 API 不給訪客用）就不導，避免登入頁又被導回首頁而來回跳。
 * 公開頁面與改密碼頁自己處理登入狀態，也不導。短時間內多支 API 一起回 401 只導一次。
 */
export function createUnauthorizedHandler({
  navigate,
  getLocation = () => (typeof window === 'undefined' ? null : window.location),
  hasLoginCookie = isLoggedIn,
  now = () => Date.now(),
  cooldownMs = 3000,
} = {}) {
  let lastAt = -Infinity
  return function onUnauthorized() {
    const loc = getLocation()
    if (!loc || typeof navigate !== 'function') return false
    const { pathname = '', search = '' } = loc
    if (isPublicPath(pathname) || pathname === '/change-password') return false
    if (hasLoginCookie()) return false
    const t = now()
    if (t - lastAt < cooldownMs) return false
    lastAt = t
    navigate(loginRedirectUrl(pathname + search))
    return true
  }
}
