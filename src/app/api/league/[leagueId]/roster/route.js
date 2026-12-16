import { withApi } from '@/lib/server/handler'
import { parseQuery } from '@/lib/server/validate'
import { getRoster } from '@/lib/server/domains/roster'

// 某位經理人某天的名單。?manager_id=&game_date=
export const GET = withApi(async (request, { params }) => {
  const { manager_id, game_date } = parseQuery(request.url, {
    manager_id: { type: 'uuid', label: '玩家編號', missing: '缺少聯盟編號或玩家編號' },
    game_date: { type: 'date', label: '日期', required: false },
  })
  return getRoster((await params).leagueId, manager_id, game_date)
}, { access: 'leagueMember', label: 'league/roster', fallback: '伺服器發生錯誤' })
