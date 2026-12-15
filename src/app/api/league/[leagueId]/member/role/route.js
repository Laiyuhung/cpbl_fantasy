import { withApi, ApiError } from '@/lib/server/handler'
import { getSessionUserId, checkLeagueRole } from '@/lib/server/auth'
import { assertRoleChangeInput, changeMemberRole } from '@/lib/server/domains/membership'

// PATCH：調整成員角色（member／Co-Commissioner）。只有聯盟的管理員或共同管理員可以；副管理員不能動副管理員。
export const PATCH = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { manager_id, role } = await request.json()
  const currentUserId = await getSessionUserId()
  if (!currentUserId) throw new ApiError(401, '尚未登入，請先登入')
  assertRoleChangeInput(leagueId, manager_id, role)
  const { role: currentRole, errorResponse } = await checkLeagueRole(currentUserId, leagueId)
  if (errorResponse) return errorResponse
  return changeMemberRole(leagueId, { currentUserId, currentRole, managerId: manager_id, role })
}, { label: 'league/member/role', fallback: '伺服器發生錯誤' })
