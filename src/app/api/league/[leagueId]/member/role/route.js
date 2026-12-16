import { withApi } from '@/lib/server/handler'
import { assertRoleChangeInput, changeMemberRole } from '@/lib/server/domains/membership'

// PATCH：調整成員角色（member／Co-Commissioner）。只有聯盟的管理員或共同管理員可以；副管理員不能動副管理員。
export const PATCH = withApi(async (request, { params }, { userId, role: currentRole }) => {
  const { leagueId } = await params
  const { manager_id, role } = await request.json()
  assertRoleChangeInput(leagueId, manager_id, role)
  return changeMemberRole(leagueId, { currentUserId: userId, currentRole, managerId: manager_id, role })
}, { access: 'leagueAdmin', label: 'league/member/role', fallback: '伺服器發生錯誤' })
