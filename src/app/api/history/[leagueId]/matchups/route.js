import { withApi } from '@/lib/server/handler'
import { getHistoryMatchups } from '@/lib/server/domains/standings'

// 歷史聯盟的對戰。成員或網站管理員才看得到（領域函式檢查）。
//   不帶 week：整季所有對戰的比分（輕量，給週次列表與對戰總覽用）
//   帶 week：那一週的對戰，每場附上各類別的兩隊數值、誰贏、各得幾分（已封存的固定資料，不再即時計算）
export const GET = withApi(
  async (request, { params }, { userId }) => getHistoryMatchups((await params).leagueId, userId, new URL(request.url).searchParams.get('week')),
  { access: 'session', label: 'history 對戰', fallback: '讀取對戰失敗' },
)
