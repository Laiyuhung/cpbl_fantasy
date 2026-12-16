import { withApi } from '@/lib/server/handler'
import { getRosters } from '@/lib/server/domains/adminLeague'

// 後台名單監控（只有網站管理員）：GET ?manager_id=…&game_date=YYYY-MM-DD
//   有 manager_id → { roster, date }；沒有 → 依暱稱分組 { rosters, members, date }；game_date 預設台灣今天
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { searchParams } = new URL(request.url)
  return getRosters(leagueId, { managerId: searchParams.get('manager_id'), gameDate: searchParams.get('game_date') })
}, { access: 'siteAdmin', label: 'Error fetching admin rosters', showRaw: true })
