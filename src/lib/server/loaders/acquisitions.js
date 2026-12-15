import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getAcquisitionUsage } from '@/lib/server/acquisitions'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import { ApiError } from '@/lib/shared/apiError'

// 某位經理人本週的異動（Add）次數：{ success, usage, limit, remaining, week }（limit／remaining 的顯示字串沿用舊格式）。
// 呼叫端要先確認是聯盟成員；失敗丟 ApiError（/acquisitions 與 players-bootstrap 共用）。
export async function loadAcquisitionSummary(leagueId, managerId) {
  if (!managerId) throw new ApiError(400, '缺少玩家編號')
  try {
    const { data: settings } = await supabase
      .from('league_settings').select('max_acquisitions_per_week').eq('league_id', leagueId).single()
    const acq = await getAcquisitionUsage(supabase, {
      leagueId, managerIds: [managerId], date: taiwanToday(),
      maxAcquisitionsPerWeek: settings?.max_acquisitions_per_week,
    })
    const usage = acq.usage[String(managerId)] || 0
    const displayLimit = acq.limit === Infinity ? 'No Maximum' : acq.limit
    return {
      success: true,
      usage,
      limit: displayLimit,
      remaining: displayLimit === 'No Maximum' ? 'Unlimited' : Math.max(0, displayLimit - usage),
      week: acq.range, // 'week' 欄位放的是格式化後的區間標籤
    }
  } catch (error) {
    console.error('Error fetching acquisitions:', error)
    throw new ApiError(500, '伺服器發生錯誤')
  }
}
