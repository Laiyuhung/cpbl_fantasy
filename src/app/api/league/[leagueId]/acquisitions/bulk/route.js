import { withApi } from '@/lib/server/handler'
import { parseBody } from '@/lib/server/validate'
import { getBulkAcquisitions } from '@/lib/server/domains/roster'

// 批次查本週加人次數：body { manager_ids?: [...] }（和成員名單取交集；不帶就是全部成員）
// body 不是 JSON 或是空的照舊當成「全部成員」
export const POST = withApi(async (request, { params }) => {
  const body = await request.json().catch(() => null)
  const { manager_ids } = parseBody(body, { manager_ids: { type: 'array', label: '經理人編號清單', required: false, max: 100 } })
  return getBulkAcquisitions((await params).leagueId, manager_ids)
}, { access: 'leagueMember', label: 'league/acquisitions/bulk', fallback: '伺服器發生錯誤' })
