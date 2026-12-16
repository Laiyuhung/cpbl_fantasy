import { withApi, ApiError } from '@/lib/server/handler'
import { removeMember, updateNickname } from '@/lib/server/domains/membership'

// 兩個方法都要是聯盟成員（或網站管理員）才能呼叫；依請求內容而定的檢查在 domains/membership。
// DELETE：自己退出聯盟，或由管理員／共同管理員移除其他成員；其餘情況一律拒絕
export const DELETE = withApi(async (request, { params }, { userId, role }) => {
  const { leagueId } = await params
  const { manager_id } = await request.json()
  if (!leagueId || !manager_id) throw new ApiError(400, '缺少聯盟編號或玩家編號')
  return removeMember(leagueId, manager_id, { actorId: userId, actorRole: role })
}, { access: 'leagueMember', label: 'league/member DELETE', fallback: '伺服器發生錯誤' })

// PATCH：改自己在這個聯盟的暱稱（manager_id 選填，帶了就必須是自己，和 requireSelf 相同）
export const PATCH = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  const { manager_id, nickname } = await request.json()
  if (manager_id !== undefined && manager_id !== null && manager_id !== '' && String(manager_id) !== userId) throw new ApiError(403, '無權以其他使用者的身分操作')
  return updateNickname(leagueId, userId, nickname)
}, { access: 'leagueMember', label: 'league/member PATCH', fallback: '伺服器發生錯誤' })
