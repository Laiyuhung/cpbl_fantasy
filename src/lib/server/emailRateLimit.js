import 'server-only'
import { getTaiwanDateString, taiwanToday } from '@/lib/shared/taiwanDate'
/** 每個帳號每天（台灣時間）可寄出的系統信上限：驗證信 + 密碼重設信合併計算 */
export const MAX_DAILY_EMAILS = 5

/**
 * 依 managers 表的 verification_email_sent_count / last_verification_email_sent_at 計算今日額度。
 * 回傳 { allowed, nextCount }；allowed 為 true 時，呼叫端寄信後應把
 * verification_email_sent_count 設為 nextCount、last_verification_email_sent_at 設為現在。
 */
export function checkDailyEmailQuota(user) {
  const isSameDay = Boolean(user?.last_verification_email_sent_at) &&
    getTaiwanDateString(new Date(user.last_verification_email_sent_at)) === taiwanToday()

  const currentCount = isSameDay ? (user.verification_email_sent_count || 0) : 0

  return {
    allowed: currentCount < MAX_DAILY_EMAILS,
    nextCount: currentCount + 1,
  }
}
