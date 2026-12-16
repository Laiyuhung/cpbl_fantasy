import { withApi } from '@/lib/server/handler'
import { getHistoryDraft } from '@/lib/server/domains/standings'

// 歷史聯盟的選秀結果：每一順位選了誰（含自動選秀標記）。成員或網站管理員才看得到（領域函式檢查）。
export const GET = withApi(
  async (_request, { params }, { userId }) => getHistoryDraft((await params).leagueId, userId),
  { access: 'session', label: 'history 選秀', fallback: '讀取選秀結果失敗' },
)
