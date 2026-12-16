import { withApi } from '@/lib/server/handler'
import { getManagerRankings } from '@/lib/server/domains/standings'

// 玩家（隊伍）排名：每位玩家已選球員的各項 Z 分數加總，與其他玩家比較。算法見 src/lib/server/domains/standings/playerRanks.js。
export const GET = withApi(
  async (request, { params }) => getManagerRankings((await params).leagueId, new URL(request.url).searchParams.get('time_window')),
  { access: 'leagueMember', label: 'league/team-rankings', fallback: '伺服器發生錯誤，請稍後再試' },
)
