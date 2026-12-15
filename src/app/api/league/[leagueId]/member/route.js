import { withApi, ApiError } from '@/lib/server/handler'
import { requireSelf, requireLeagueRole, getSessionUserId } from '@/lib/server/auth'
import { removeMember, updateNickname } from '@/lib/server/domains/membership'

// DELETE：自己退出聯盟，或由管理員／共同管理員移除其他成員；其餘情況一律拒絕
export const DELETE = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { manager_id } = await request.json()
  if (!leagueId || !manager_id) throw new ApiError(400, '缺少聯盟編號或玩家編號')

  const sessionUserId = await getSessionUserId()
  if (!sessionUserId) throw new ApiError(401, '請先登入')
  let actorRole = null
  if (String(manager_id) !== sessionUserId) {
    const { errorResponse, role } = await requireLeagueRole(leagueId)
    if (errorResponse) return errorResponse
    actorRole = role
  }
  return removeMember(leagueId, manager_id, actorRole)
}, { label: 'league/member DELETE', fallback: '伺服器發生錯誤' })

// PATCH：改自己在這個聯盟的暱稱
export const PATCH = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { manager_id, nickname } = await request.json()
  const { errorResponse, userId } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse
  return updateNickname(leagueId, userId, nickname)
}, { label: 'league/member PATCH', fallback: '伺服器發生錯誤' })
