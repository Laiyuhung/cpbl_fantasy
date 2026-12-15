import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getLeagueOverviewData } from '@/lib/server/getLeagueOverviewData'
import { ApiError } from '@/lib/shared/apiError'

// 聯盟總覽（/api/league/[id] 與 players-bootstrap 共用）。呼叫端要先確認讀取權限；失敗丟 ApiError。
export async function loadLeagueOverview(leagueId) {
  try {
    return await getLeagueOverviewData(supabase, leagueId)
  } catch (error) {
    console.error('Server error:', error)
    const status = error.statusCode || 500
    throw new ApiError(status, status === 404 ? '找不到這個聯盟' : '伺服器發生錯誤')
  }
}
