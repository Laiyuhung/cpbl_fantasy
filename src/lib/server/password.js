import 'server-only'
import { hashPassword, verifyPassword } from '@/lib/server/passwordHash'
import supabase from '@/lib/server/supabaseAdmin'
import { ApiError } from '@/lib/server/handler'
import { passwordVersion, rememberSessionVersion, issueSession, sessionCookieOptions, SESSION_COOKIE } from '@/lib/shared/session'
import { sessionEpochOf } from '@/lib/server/sessionEpoch'

export const MIN_PASSWORD_LENGTH = 6

/**
 * 改密碼的唯一實作（個人頁、首次登入強制改密碼都走這裡）。
 * - must_change_password = true 的帳號（管理員重設／首次登入）可不帶 currentPassword；其他人一律要舊密碼。
 * - 新密碼至少 6 個字元，且不能與目前密碼相同。
 * - 成功後 must_change_password 改為 false，密碼版本改變 → 其他裝置的舊 session 失效；
 *   回傳這個裝置要用的新 session（呼叫端把它寫進 cookie）。
 * 驗證失敗一律 throw ApiError（400／401／404），資料庫錯誤原樣 throw 讓 withApi 轉成中文 500。
 */
export async function changePassword({ userId, currentPassword, newPassword }) {
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new ApiError(400, `密碼長度至少需要 ${MIN_PASSWORD_LENGTH} 個字元`)
  }

  const { data: user, error } = await supabase
    .from('managers')
    .select('manager_id, password, must_change_password')
    .eq('manager_id', userId)
    .single()
  if (error || !user) throw new ApiError(404, '找不到這個使用者')

  if (!user.must_change_password) {
    if (!currentPassword) throw new ApiError(400, '請輸入目前的密碼')
    const valid = await verifyPassword(String(currentPassword), user.password)
    if (!valid) throw new ApiError(401, '目前的密碼不正確')
  }

  if (await verifyPassword(newPassword, user.password)) {
    throw new ApiError(400, '新密碼不能與目前密碼相同')
  }

  const hashed = await hashPassword(newPassword)
  const { error: updErr } = await supabase
    .from('managers')
    .update({ password: hashed, must_change_password: false })
    .eq('manager_id', userId)
  if (updErr) throw updErr

  const version = await passwordVersion(hashed)
  const epoch = await sessionEpochOf(userId)
  rememberSessionVersion(userId, version, epoch)
  return { session: await issueSession(userId, version, epoch) }
}

/** 把換發的新 session 寫進回應的 cookie（這個裝置不用重新登入） */
export function setSessionCookie(response, session) {
  response.cookies.set(SESSION_COOKIE, session, sessionCookieOptions({ httpOnly: true }))
  return response
}
