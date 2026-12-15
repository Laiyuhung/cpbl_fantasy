// 前端「我是誰」的唯一入口（和伺服器端 auth.js 的 getSessionUserId 對稱）。
// 目前是讀 user_id cookie（名稱在 shared/session.js 的 USER_COOKIE）；之後 session 格式若改變，只要改這個檔。
// 注意：這個值只是給畫面用（要不要顯示、帶進請求的參數），真正的身分驗證一律在伺服器端用 session cookie。
import { USER_COOKIE } from '@/lib/shared/session'

/** 目前登入者的 manager id；沒登入或在伺服器端渲染（沒有 document）時回空字串 */
export function getMyManagerId() {
  if (typeof document === 'undefined') return ''
  const row = document.cookie.split('; ').find((r) => r.startsWith(`${USER_COOKIE}=`))
  if (!row) return ''
  const value = row.slice(USER_COOKIE.length + 1)
  try { return decodeURIComponent(value) } catch { return value }
}

/** 有沒有登入（只看前端 cookie；導頁用，不是安全判斷） */
export function isLoggedIn() {
  return getMyManagerId() !== ''
}
