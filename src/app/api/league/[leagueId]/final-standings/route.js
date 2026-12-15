import { withApi } from '@/lib/server/handler'
import { getFinalStandings } from '@/lib/server/domains/standings'

// 聯盟最終排名（賽季結束後）
export const GET = withApi(async (_request, { params }) => getFinalStandings((await params).leagueId),
  { access: 'leagueMember', label: 'league/final-standings', fallback: '發生未預期的錯誤' })
