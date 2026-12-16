import { withApi } from '@/lib/server/handler'
import { getHistoryLeagueSummary } from '@/lib/server/domains/standings'

// 單一歷史聯盟的概況：設定、成員、最終戰績、賽程、季後賽。（每週對戰、異動、選秀各有自己的 API）
// 要登入；是不是歷史聯盟、是不是成員或網站管理員由領域函式檢查（404／403）。
export const GET = withApi(
  async (_request, { params }, { userId }) => getHistoryLeagueSummary((await params).leagueId, userId),
  { access: 'session', label: 'history 聯盟概況', fallback: '讀取聯盟失敗' },
)
