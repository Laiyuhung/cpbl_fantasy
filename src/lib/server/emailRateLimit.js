import 'server-only'
/** 每個帳號每天（台灣時間）可寄出的系統信上限：驗證信 + 密碼重設信合併計算 */
export const MAX_DAILY_EMAILS = 5

function toTaiwanDate(date) {
  return new Date(new Date(date).toLocaleString('en-US', { timeZone: 'Asia/Taipei' }))
}

/**
 * 依 managers 表的 verification_email_sent_count / last_verification_email_sent_at 計算今日額度。
 * 回傳 { allowed, nextCount }；allowed 為 true 時，呼叫端寄信後應把
 * verification_email_sent_count 設為 nextCount、last_verification_email_sent_at 設為現在。
 */
export function checkDailyEmailQuota(user) {
  const now = toTaiwanDate(new Date())
  const lastSent = user?.last_verification_email_sent_at
    ? toTaiwanDate(user.last_verification_email_sent_at)
    : null

  const isSameDay = lastSent &&
    now.getDate() === lastSent.getDate() &&
    now.getMonth() === lastSent.getMonth() &&
    now.getFullYear() === lastSent.getFullYear()

  const currentCount = isSameDay ? (user.verification_email_sent_count || 0) : 0

  return {
    allowed: currentCount < MAX_DAILY_EMAILS,
    nextCount: currentCount + 1,
  }
}
