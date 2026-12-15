import { withApi } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getDraftRoster } from '@/lib/server/domains/draft'

// 選秀陣容由選秀結果自動排位（不再由玩家手動指定）：盡量先發，放不下才放 BN。
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const managerId = new URL(request.url).searchParams.get('manager_id')
  if (!leagueId || !managerId) return getDraftRoster(leagueId, managerId) // 缺參數：由 service 回 400
  const { errorResponse } = await requireLeagueReadable(leagueId)
  if (errorResponse) return errorResponse
  return getDraftRoster(leagueId, managerId)
}, { label: 'draft/roster', fallback: '伺服器發生錯誤' })
