import { withApi } from '@/lib/server/handler'
import { getTransactions } from '@/lib/server/domains/adminLeague'

// 後台異動監控（只有網站管理員）：交易紀錄、waiver 申請與順位
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  return getTransactions(leagueId)
}, { access: 'siteAdmin', label: 'Admin transactions error', fallback: '伺服器發生錯誤' })
