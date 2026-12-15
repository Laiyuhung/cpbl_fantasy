import { withApi } from '@/lib/server/handler'
import { getWeekStats } from '@/lib/server/domains/matchup'

export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const sp = new URL(request.url).searchParams
  return getWeekStats(leagueId, sp.get('week'), { metaOnly: sp.get('metaOnly') === '1' })
}, { access: 'leagueMember', label: 'matchups/stats', fallback: '發生未預期的錯誤' })
