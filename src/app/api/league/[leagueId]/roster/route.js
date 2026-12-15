import { withApi } from '@/lib/server/handler'
import { getRoster } from '@/lib/server/domains/roster'

// 某位經理人某天的名單。?manager_id=&game_date=
export const GET = withApi(async (request, { params }) => {
  const sp = new URL(request.url).searchParams
  return getRoster((await params).leagueId, sp.get('manager_id'), sp.get('game_date'))
}, { access: 'leagueMember', label: 'league/roster', fallback: '伺服器發生錯誤' })
