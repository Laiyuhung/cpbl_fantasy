import { withApi } from '@/lib/server/handler'
import { getWeekMatchups } from '@/lib/server/domains/matchup'

export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  return getWeekMatchups(leagueId, new URL(request.url).searchParams.get('week'))
}, { access: 'leagueMember', label: 'matchups', fallback: '發生未預期的錯誤' })
