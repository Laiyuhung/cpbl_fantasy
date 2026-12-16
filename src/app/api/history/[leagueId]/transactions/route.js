import { withApi } from '@/lib/server/handler'
import { getHistoryTransactions } from '@/lib/server/domains/standings'

// 歷史聯盟的異動紀錄（新增／釋出／Waiver／交易），由新到舊。成員或網站管理員才看得到（領域函式檢查）。
export const GET = withApi(
  async (_request, { params }, { userId }) => getHistoryTransactions((await params).leagueId, userId),
  { access: 'session', label: 'history 異動', fallback: '讀取異動失敗' },
)
