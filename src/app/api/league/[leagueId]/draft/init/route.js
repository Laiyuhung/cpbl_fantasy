import { withApi, ApiError } from '@/lib/server/handler'
import { requireSelf, checkLeagueRole } from '@/lib/server/auth'
import { initDraft } from '@/lib/server/domains/draft'

// 產生選秀順序並初始化選秀（隨機蛇形順位）。只有主委／共同管理員，且隊伍名單已鎖定。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { managerId: claimed } = await request.json().catch(() => ({}))
  const { errorResponse, userId: managerId } = await requireSelf(claimed)
  if (errorResponse) return errorResponse
  if (!managerId) throw new ApiError(400, '缺少玩家編號')
  const { errorResponse: roleError } = await checkLeagueRole(managerId, leagueId)
  if (roleError) return roleError
  return initDraft(leagueId)
}, { label: 'draft/init' })
