import 'server-only'
// 登入次數限制（資料庫函式見 supabase/migrations/20261226_login_rate_limit.sql）。
//   · 同一個信箱：15 分鐘內輸錯 5 次 → 鎖 15 分鐘；同一個 IP：15 分鐘內輸錯 30 次 → 鎖 15 分鐘。
//   · 信箱不存在也照樣計次（回應跟密碼錯誤一樣，不洩漏帳號是否存在）。
//   · 資料庫還沒執行那份 SQL、或查詢失敗時：不限制、照常登入（寧可放行也不要把所有人鎖在外面）。
import crypto from 'crypto'
import supabase from '@/lib/server/supabaseAdmin'

const EMAIL_RULE = { max: 5, windowMin: 15, lockMin: 15 }
const IP_RULE = { max: 30, windowMin: 15, lockMin: 15 }

export const LOGIN_LOCKED_MESSAGE = '登入失敗次數太多，請 15 分鐘後再試；如果這個信箱已註冊，我們也寄了解鎖連結到信箱，點開即可立即解除'
const UNLOCK_TTL_MIN = 60

export function clientIp(request) {
  const fwd = request.headers.get('x-forwarded-for')
  return (fwd ? fwd.split(',')[0] : request.headers.get('x-real-ip') || '').trim() || 'unknown'
}

const emailKey = (email) => `email:${String(email || '').trim().toLowerCase().slice(0, 254)}`
const ipKey = (ip) => `ip:${ip}`

/** 現在被鎖住嗎？回傳鎖到什麼時候（Date），沒被鎖回 null */
export async function loginLockedUntil(email, ip) {
  try {
    const { data, error } = await supabase.rpc('login_rate_status', { p_keys: [emailKey(email), ipKey(ip)] })
    if (error || !data) return null
    return new Date(data)
  } catch {
    return null
  }
}

/** 記一次失敗（信箱與 IP 各一筆）。回傳 { emailLockedNow }：這一次剛好把「信箱」鎖住（API 只在這時寄解鎖信） */
export async function recordLoginFailure(email, ip) {
  try {
    const [byEmail] = await Promise.all([
      supabase.rpc('login_rate_fail', { p_key: emailKey(email), p_max: EMAIL_RULE.max, p_window_min: EMAIL_RULE.windowMin, p_lock_min: EMAIL_RULE.lockMin }),
      supabase.rpc('login_rate_fail', { p_key: ipKey(ip), p_max: IP_RULE.max, p_window_min: IP_RULE.windowMin, p_lock_min: IP_RULE.lockMin }),
    ])
    return { emailLockedNow: byEmail?.data === true }
  } catch { return { emailLockedNow: false } /* 記不到就算了，不擋登入 */ }
}

/**
 * 產生解鎖 token（隨機 32 bytes，資料庫只存 SHA-256 雜湊）。
 * 這個信箱已經有未過期的 token（上一封解鎖信還有效）就回 null，不再寄第二封。
 */
export async function issueUnlockToken(email) {
  try {
    const token = crypto.randomBytes(32).toString('hex')
    const { data, error } = await supabase.rpc('login_unlock_set', { p_key: emailKey(email), p_hash: hashToken(token), p_minutes: UNLOCK_TTL_MIN })
    if (error || data !== true) return null
    return token
  } catch { return null }
}

/** 用解鎖連結裡的 token 解鎖；成功回 true（一個 token 只能用一次） */
export async function consumeUnlockToken(token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return false
  try {
    const { data, error } = await supabase.rpc('login_unlock_use', { p_hash: hashToken(token) })
    return !error && data === true
  } catch { return false }
}

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

/** 登入成功：清掉這個信箱的失敗紀錄 */
export async function clearLoginFailures(email) {
  try { await supabase.rpc('login_rate_clear', { p_key: emailKey(email) }) } catch { /* 忽略 */ }
}
