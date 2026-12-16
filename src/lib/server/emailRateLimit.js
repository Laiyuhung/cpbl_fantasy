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

/**
 * 寄信前在資料庫「原子地」扣一次今日額度（#178）：同時送來的好幾個請求，最多只有 MAX_DAILY_EMAILS 個會扣到。
 * 只靠 checkDailyEmailQuota 先讀再寫時，同時送 10 個請求會 10 個都通過（本機實測寄出 10 封）。
 * 回傳 true＝扣到了、可以寄；false＝今天額度已用完，不寄。
 * 資料庫還沒有 claim_daily_email_quota（migration 20270156 還沒跑）時退回舊做法：照 fallbackNextCount 直接寫入並放行。
 */
export async function claimDailyEmailQuota(supabase, managerId, fallbackNextCount) {
  const { data, error } = await supabase.rpc('claim_daily_email_quota', { p_manager_id: managerId, p_max: MAX_DAILY_EMAILS })
  if (!error) return data !== null && data !== undefined
  if (error.code === 'PGRST202' || error.code === '42883') {
    const { error: updErr } = await supabase
      .from('managers')
      .update({ verification_email_sent_count: fallbackNextCount, last_verification_email_sent_at: new Date().toISOString() })
      .eq('manager_id', managerId)
    if (updErr) throw updErr
    return true
  }
  throw error
}
