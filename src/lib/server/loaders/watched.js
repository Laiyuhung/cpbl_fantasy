import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { friendlyError, ApiError } from '@/lib/shared/apiError'

// 某位經理人在某聯盟的關注名單。呼叫端要先確認身分（requireSelfInLeague）。
// 回傳 { success, watched, watchedIds }；失敗丟 ApiError（/api/watched 與 players-bootstrap 共用）。
export async function loadWatched(leagueId, managerId) {
  if (!leagueId || !managerId) throw new ApiError(400, '缺少聯盟編號或玩家編號')
  let data
  try {
    const res = await supabase
      .from('watched_players')
      .select('id, player_id, created_at')
      .eq('league_id', leagueId)
      .eq('manager_id', managerId)
      .order('created_at', { ascending: false })
    if (res.error) {
      console.error('Error fetching watched players:', res.error)
      throw new ApiError(500, friendlyError(res.error))
    }
    data = res.data
  } catch (err) {
    if (err instanceof ApiError) throw err
    console.error('Error in GET /api/watched:', err)
    throw new ApiError(500, '伺服器發生錯誤')
  }
  return { success: true, watched: data || [], watchedIds: (data || []).map((w) => w.player_id) }
}
