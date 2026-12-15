import { withApi } from '@/lib/server/handler'
import { getLiveStandings } from '@/lib/server/domains/standings'

// 即時排名（v_live_league_standings）。必須是這個聯盟的成員（或網站管理員）（#70）。
export const GET = withApi(async (_request, { params }) => getLiveStandings((await params).leagueId),
  { access: 'leagueMember', label: 'league/standings/live', fallback: '發生未預期的錯誤' })
