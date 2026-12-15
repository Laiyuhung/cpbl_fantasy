import 'server-only'
import { getRankedList, RANK_TIME_WINDOWS } from '@/lib/server/playerRanks'
import { friendlyError, ApiError } from '@/lib/shared/apiError'

// 聯盟球員排行榜。呼叫端要先確認讀取權限（requireLeagueReadable）。
// 回傳 { success, rankings }；失敗丟 ApiError（/rankings 與 players-bootstrap 共用）。
export async function loadRankings(leagueId, timeWindow) {
  if (!RANK_TIME_WINDOWS.includes(timeWindow)) throw new ApiError(400, 'time_window 不在支援的範圍內')
  if (!leagueId) throw new ApiError(400, '缺少聯盟編號')
  try {
    return { success: true, rankings: await getRankedList(leagueId, timeWindow) }
  } catch (error) {
    if (error?.status === 404) throw new ApiError(404, '找不到設定')
    console.error('Server error:', error)
    throw new ApiError(500, friendlyError(error))
  }
}
