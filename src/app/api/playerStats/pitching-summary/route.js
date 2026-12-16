import { withApi } from '@/lib/server/handler'
import { getSummaryStats } from '@/lib/server/domains/player'

// 投手統計彙總（v_pitching_summary）。?time_window=（已知區間）、?league_id=（uuid，積分制聯盟會多 fp）。不需要登入。
export const GET = withApi(async (request) => {
  const { searchParams } = new URL(request.url)
  return getSummaryStats('pitching', { timeWindow: searchParams.get('time_window') || undefined, leagueId: searchParams.get('league_id') })
}, { label: 'playerStats/pitching-summary', fallback: '發生未預期的錯誤' })
