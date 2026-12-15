import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { isSiteAdmin } from '@/lib/server/auth'
import { FLAGS } from '@/lib/server/systemFlags'

// system_settings 裡「停用建立聯盟」的鍵。首頁、導覽列、建立聯盟表單讀它來灰掉按鈕；
// 真正的把關在這裡（#205）：只擋畫面的話，直接呼叫 API 或停用前就開著的分頁仍然建得起來。
export const DISABLE_CREATE_LEAGUE_KEY = FLAGS.disableCreateLeague.key

/**
 * 建立「新」聯盟前檢查開關。
 *  · 續開聯盟（renewFrom）由 renew_enabled 另外管，不受這個旗標限制
 *  · 網站管理員不受限
 *  · 讀不到旗標（資料庫失敗）時回 500，不放行也不假裝成「已停用」
 * 回傳 { ok: true } 或 { ok: false, status, error }。
 */
export async function checkCreateLeagueOpen({ userId, renewFrom = null } = {}) {
  if (renewFrom) return { ok: true }

  const { data, error } = await supabaseAdmin
    .from('system_settings')
    .select('value_bool')
    .eq('key', DISABLE_CREATE_LEAGUE_KEY)
    .maybeSingle()
  if (error) {
    console.error('讀取 disable_create_league 失敗:', error)
    return { ok: false, status: 500, error: '無法確認是否開放建立聯盟，請稍後再試' }
  }
  if (!data?.value_bool) return { ok: true }

  let admin = false
  try {
    admin = await isSiteAdmin(userId, { fresh: true })
  } catch (e) {
    console.error('檢查網站管理員失敗:', e)
    return { ok: false, status: 500, error: '無法確認是否開放建立聯盟，請稍後再試' }
  }
  if (admin) return { ok: true }
  return { ok: false, status: 403, error: '目前暫停建立新聯盟' }
}
