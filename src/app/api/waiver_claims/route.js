import { withApi } from '@/lib/server/handler'
import { requireSelfInLeague } from '@/lib/server/auth'
import { addWaiverClaim } from '@/lib/server/domains/roster'

// POST /api/waiver_claims：送出 Waiver 申請。優先序與寫入由資料庫 add_waiver_claim 在同一個交易完成（#111）。
export const POST = withApi(async (request) => {
  const body = await request.json()
  const { errorResponse, userId } = await requireSelfInLeague(body.manager_id, body.league_id)
  if (errorResponse) return errorResponse
  return addWaiverClaim({ ...body, manager_id: userId })
}, { label: 'waiver_claims POST' })
