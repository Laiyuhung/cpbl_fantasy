import { withApi } from '@/lib/server/handler'
import { getPlayoffPlan } from '@/lib/server/domains/standings'

// 季後賽＋排名賽對戰圖資料（資料庫函式 playoff_plan：就算還沒開打也有完整賽程）。
export const GET = withApi(async (_request, { params }) => getPlayoffPlan((await params).leagueId),
  { access: 'leagueMember', label: 'league/playoff-plan' })
