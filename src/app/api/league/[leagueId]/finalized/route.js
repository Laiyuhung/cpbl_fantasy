import { withApi } from '@/lib/server/handler'
import { getSessionUserId, checkLeagueRole } from '@/lib/server/auth'
import { setTeamsFinalized } from '@/lib/server/domains/standings'
import { ApiError } from '@/lib/shared/apiError'

// 鎖定／解除鎖定隊伍名單：只有聯盟的管理員或共同管理員，且只有選秀前。
export const PATCH = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { is_finalized } = await request.json()
  const currentUserId = await getSessionUserId()
  if (!currentUserId) throw new ApiError(401, '請先登入')
  const { errorResponse } = await checkLeagueRole(currentUserId, leagueId)
  if (errorResponse) return errorResponse
  return setTeamsFinalized(leagueId, currentUserId, is_finalized)
}, { label: 'league/finalized', fallback: '發生未預期的錯誤' })
