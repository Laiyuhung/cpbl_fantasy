import { withApi, ApiError } from '@/lib/server/handler'
import { requireSelf } from '@/lib/server/auth'
import { listMyLeagues } from '@/lib/server/domains/membership'

// 我參加的聯盟（含戰績與本週對戰）。body { user_id }（選填，帶了就必須是自己）
export const POST = withApi(async (request) => {
  const { user_id } = await request.json()
  const { errorResponse, userId } = await requireSelf(user_id)
  if (errorResponse) return errorResponse
  if (!userId) throw new ApiError(400, '缺少使用者編號')
  return listMyLeagues(userId)
}, { label: 'managers/leagues', fallback: '伺服器發生錯誤' })
