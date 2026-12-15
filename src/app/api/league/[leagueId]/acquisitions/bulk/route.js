import { withApi } from '@/lib/server/handler'
import { getBulkAcquisitions } from '@/lib/server/domains/roster'

// 批次查本週加人次數：body { manager_ids?: [...] }（和成員名單取交集；不帶就是全部成員）
export const POST = withApi(async (request, { params }) => {
  const body = await request.json().catch(() => null)
  return getBulkAcquisitions((await params).leagueId, body?.manager_ids)
}, { access: 'leagueMember', label: 'league/acquisitions/bulk', fallback: '伺服器發生錯誤' })
