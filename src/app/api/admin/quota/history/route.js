import { withApi } from '@/lib/server/handler'
import { getQuotaHistoryOf } from '@/lib/server/domains/adminLeague'

// 後台「額度管理」：某位玩家的額度增減明細（新到舊）。GET ?manager_id=…&limit=50（只有網站管理員）
export const GET = withApi(async (request) => {
  const { searchParams } = new URL(request.url)
  return getQuotaHistoryOf(searchParams.get('manager_id'), searchParams.get('limit'))
}, { access: 'siteAdmin', label: 'admin/quota/history GET', fallback: '讀取失敗', showRaw: true })
