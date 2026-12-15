import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { isNotificationKind } from '@/lib/shared/notificationKinds'

/**
 * 應用程式端發一則站內通知（呼叫資料庫的 notify_one：它會處理個人開關、靜音聯盟、全站總開關與 dedupe）。
 * 回傳 { error }（資料庫錯誤；種類不在清單內也會回 error，不會送出）。
 * 批次發送請用 notify_many（見 highlightNotify.js）。
 */
export async function notify({ managerId, leagueId = null, kind, title, body = null, link = null, dedupe = null }, supabase = supabaseAdmin) {
  if (!isNotificationKind(kind)) return { error: new Error(`未知的通知種類：${kind}`) }
  const { error } = await supabase.rpc('notify_one', {
    p_manager: managerId, p_league: leagueId, p_kind: kind,
    p_title: title, p_body: body, p_link: link, p_dedupe: dedupe,
  })
  return { error: error || null }
}
