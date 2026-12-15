import { withApi } from '@/lib/server/handler'
import { getStandings } from '@/lib/server/domains/standings'

// 聯盟排名（含 waiver 順位與是否已確定晉級季後賽）
export const GET = withApi(async (_request, { params }) => getStandings((await params).leagueId),
  { access: 'leagueMember', label: 'league/standings', fallback: '發生未預期的錯誤' })
