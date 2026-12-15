import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { ApiError } from '@/lib/shared/apiError'

// 聯盟所有球員的持有狀態。呼叫端要先確認讀取權限（requireLeagueReadable）。
// 回傳 { success, ownerships }；失敗丟 ApiError（/ownership 與 players-bootstrap 共用）。
export async function loadOwnerships(leagueId) {
  if (!leagueId) throw new ApiError(400, '缺少聯盟編號')
  let res
  try {
    res = await supabase.from('league_player_ownership').select('*').eq('league_id', leagueId)
  } catch (err) {
    console.error('Server error:', err)
    throw new ApiError(500, '伺服器發生錯誤')
  }
  if (res.error) {
    console.error('Supabase error:', res.error)
    throw new ApiError(500, '讀取持有資料失敗')
  }
  return { success: true, ownerships: res.data || [] }
}
