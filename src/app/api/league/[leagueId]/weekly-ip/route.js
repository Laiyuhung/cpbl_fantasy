import { withApi } from '@/lib/server/handler'
import { parseQuery } from '@/lib/server/validate'
import { getWeeklyIp } from '@/lib/server/domains/roster'

// 本週投球局數與加人次數。?manager_id=&date=&source=boxscore
export const GET = withApi(async (request, { params }) => {
  const { manager_id, date, source } = parseQuery(request.url, {
    manager_id: { type: 'uuid', label: '玩家編號' },
    date: { type: 'date', label: '日期', required: false },
    source: { type: 'enum', oneOf: ['boxscore'], label: '資料來源', required: false },
  })
  return getWeeklyIp((await params).leagueId, manager_id, { date, source })
}, { access: 'leagueMember', label: 'league/weekly-ip' })
