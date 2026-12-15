import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { normalizeRosterPositions as sortRosterPositions } from '@/lib/shared/rosterSlots'
import { ApiError } from '@/lib/shared/apiError'

// 單一聯盟的完整設定＋狀態。呼叫端要先確認讀取權限（requireLeagueReadable）。
// 回傳 { success, data, status }；失敗丟 ApiError（/league-settings 與 players-bootstrap 共用）。
export async function loadLeagueSettings(leagueId) {
  try {
    const { data, error } = await supabase.from('league_settings').select('*').eq('league_id', leagueId).single()
    if (error) throw new ApiError(404, '找不到聯盟設定')

    // 重新排序 roster_positions（因为 PostgreSQL jsonb 会按字典序存储）
    if (data.roster_positions) data.roster_positions = sortRosterPositions(data.roster_positions)

    // 取得狀態（若沒有就回傳 null）
    const { data: statusData, error: statusError } = await supabase.from('league_statuses').select('status').eq('league_id', leagueId).single()
    return { success: true, data, status: statusError ? null : statusData?.status ?? null }
  } catch (error) {
    if (error instanceof ApiError) throw error
    console.error('Server error:', error)
    throw new ApiError(500, '伺服器發生錯誤，請稍後再試')
  }
}
