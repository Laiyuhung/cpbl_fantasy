import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { isSiteAdmin } from '@/lib/server/auth'
import { FLAGS } from '@/lib/server/systemFlags'
import { loadCreateCutoff } from '@/lib/server/createSeasonGate'
import { createClosedMessage } from '@/lib/shared/createCutoff'

// system_settings 裡「停用建立聯盟」的鍵。首頁、導覽列、建立聯盟表單讀它來灰掉按鈕；
// 真正的把關在這裡（#205）：只擋畫面的話，直接呼叫 API 或停用前就開著的分頁仍然建得起來。
export const DISABLE_CREATE_LEAGUE_KEY = FLAGS.disableCreateLeague.key

/**
 * 建立「新」聯盟前檢查開關，以及「日期截止」（#507）。
 *  · 開關：續開聯盟（renewFrom）由 renew_enabled 另外管，不受 disable_create_league 限制
 *  · 日期截止：最晚可選開始計分日的前 CREATE_CUTOFF_DAYS 天起，建立與續開都停止（續開也要過這一關）
 *  · 網站管理員兩者都不受限
 *  · 讀不到旗標或賽季日期（資料庫失敗）時回 500，不放行也不假裝成「已停用／已截止」
 * 回傳 { ok: true } 或 { ok: false, status, error, reason? }。
 * 這一關在扣額度之前（呼叫端 POST /api/league-settings 一開始就檢查）。
 */
export async function checkCreateLeagueOpen({ userId, renewFrom = null, today } = {}) {
  const unknown = { ok: false, status: 500, error: '無法確認是否開放建立聯盟，請稍後再試' }
  let adminPromise = null
  const isAdmin = () => (adminPromise ||= isSiteAdmin(userId, { fresh: true }))

  if (!renewFrom) {
    const { data, error } = await supabaseAdmin
      .from('system_settings')
      .select('value_bool')
      .eq('key', DISABLE_CREATE_LEAGUE_KEY)
      .maybeSingle()
    if (error) {
      console.error('讀取 disable_create_league 失敗:', error)
      return unknown
    }
    if (data?.value_bool) {
      try {
        if (!(await isAdmin())) return { ok: false, status: 403, error: '目前暫停建立新聯盟' }
      } catch (e) {
        console.error('檢查網站管理員失敗:', e)
        return unknown
      }
    }
  }

  // 日期截止：先看日期，沒截止就不必查管理員
  let cutoff
  try {
    ;({ cutoff } = await loadCreateCutoff({ today }))
  } catch (e) {
    console.error('讀取賽季日期失敗:', e)
    return unknown
  }
  if (!cutoff.closed) return { ok: true }
  try {
    if (await isAdmin()) return { ok: true }
  } catch (e) {
    console.error('檢查網站管理員失敗:', e)
    return unknown
  }
  return { ok: false, status: 403, reason: 'season-closed', error: createClosedMessage(cutoff, renewFrom ? '續開' : '建立') }
}
