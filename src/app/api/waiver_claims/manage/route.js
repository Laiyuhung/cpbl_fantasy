import { withApi } from '@/lib/server/handler'
import { requireSelf } from '@/lib/server/auth'
import { listMyClaims, cancelClaim, reorderClaims } from '@/lib/server/domains/roster'

// GET ?league_id=&manager_id= 我的待處理申請（含今天已處理的結果）
export const GET = withApi(async (request) => {
  const sp = new URL(request.url).searchParams
  const managerId = sp.get('manager_id')
  const { errorResponse } = await requireSelf(managerId)
  if (errorResponse) return errorResponse
  return listMyClaims(sp.get('league_id'), managerId)
}, { label: 'waiver_claims/manage GET' })

// DELETE { claim_id, manager_id } 取消申請
export const DELETE = withApi(async (request) => {
  const { claim_id, manager_id } = await request.json()
  const { errorResponse } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse
  return cancelClaim(manager_id, claim_id)
}, { label: 'waiver_claims/manage DELETE' })

// PUT { claims_order: [{ id, priority }], manager_id } 重新排序
export const PUT = withApi(async (request) => {
  const { claims_order, manager_id } = await request.json()
  const { errorResponse } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse
  return reorderClaims(manager_id, claims_order)
}, { label: 'waiver_claims/manage PUT' })
