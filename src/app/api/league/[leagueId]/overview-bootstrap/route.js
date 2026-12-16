import { withApi } from '@/lib/server/handler'
import { getOverviewBootstrap } from '@/lib/server/domains/leagueRead'

// 聯盟首頁一次取回。必須是這個聯盟的成員（或網站管理員）（#70）。
export const GET = withApi(
  async (_request, { params }, { userId }) => getOverviewBootstrap((await params).leagueId, userId),
  { access: 'leagueMember', label: 'overview-bootstrap', fallback: '伺服器發生錯誤' },
)
