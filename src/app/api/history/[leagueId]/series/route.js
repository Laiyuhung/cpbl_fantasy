import { withApi } from '@/lib/server/handler'
import { getHistorySeries } from '@/lib/server/domains/standings'

// 同一個盟「歷年排名統整」：每個賽季的最終名次。這個盟任何一年的成員或網站管理員看得到（領域函式檢查）。
export const GET = withApi(
  async (_request, { params }, { userId }) => getHistorySeries((await params).leagueId, userId),
  { access: 'session', label: 'history 歷年排名', fallback: '讀取歷年排名失敗' },
)
