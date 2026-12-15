import { withApi } from '@/lib/server/handler'
import { getWeeklyIp } from '@/lib/server/domains/roster'

// 本週投球局數與加人次數。?manager_id=&date=&source=boxscore
export const GET = withApi(async (request, { params }) => {
  const sp = new URL(request.url).searchParams
  return getWeeklyIp((await params).leagueId, sp.get('manager_id'), { date: sp.get('date'), source: sp.get('source') })
}, { access: 'leagueMember', label: 'league/weekly-ip' })
