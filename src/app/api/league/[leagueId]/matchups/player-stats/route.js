import { withApi } from '@/lib/server/handler'
import { getWeekPlayerStats } from '@/lib/server/domains/matchup'

export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const sp = new URL(request.url).searchParams
  return getWeekPlayerStats(leagueId, sp.get('week'), sp.get('manager_id'))
}, { access: 'leagueMember', label: 'matchups/player-stats' })
