// 建立聯盟額度（帳本版）。資料表與函式見 supabase/migrations/20261117_league_quota_ledger.sql。
// 只能在伺服器端使用：帳本表只開放 service role，前端金鑰讀寫不到。
import supabaseAdmin from '@/lib/supabaseAdmin'

/** 目前剩餘額度。會先把尚未入帳的購買補進帳本。 */
export async function getQuotaBalance(managerId) {
  const { error: syncError } = await supabaseAdmin.rpc('sync_league_quota', { p_manager_id: managerId })
  if (syncError) return { error: syncError }

  const { data, error } = await supabaseAdmin
    .from('league_quota_balance')
    .select('balance')
    .eq('manager_id', managerId)
    .maybeSingle()
  if (error) return { error }
  return { balance: data?.balance ?? 0 }
}

/** 最近的增減紀錄（新到舊）。 */
export async function getQuotaHistory(managerId, limit = 20) {
  const { data, error } = await supabaseAdmin
    .from('league_quota_ledger')
    .select('id, delta, reason, league_id, note, created_at')
    .eq('manager_id', managerId)
    .order('created_at', { ascending: false })
    .limit(limit)
  return { history: data || [], error }
}

/** 扣一點額度。成功回傳 { ledgerId }；餘額不足 ledgerId 為 null。 */
export async function consumeQuota(managerId) {
  const { data, error } = await supabaseAdmin.rpc('consume_league_quota', { p_manager_id: managerId })
  if (error) return { error }
  return { ledgerId: data || null }
}

/** 聯盟建立成功後，把那筆扣款綁到聯盟上（查帳用，失敗也不影響建立）。 */
export async function attachQuotaToLeague(ledgerId, leagueId) {
  const { error } = await supabaseAdmin.from('league_quota_ledger').update({ league_id: leagueId }).eq('id', ledgerId)
  if (error) console.warn('Failed to attach quota ledger to league:', error.message)
}

/** 建立失敗時退回額度。 */
export async function refundQuota(ledgerId, note) {
  const { error } = await supabaseAdmin.rpc('refund_league_quota', { p_ledger_id: ledgerId, p_note: note || null })
  if (error) console.error('Failed to refund quota:', error.message)
}
