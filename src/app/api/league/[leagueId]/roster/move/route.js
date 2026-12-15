import { withApi } from '@/lib/server/handler'
import { requireSelf } from '@/lib/server/auth'
import { moveRoster } from '@/lib/server/domains/roster'

// 移動名單位置（交換／換到 BN、NA）。規則在 domains/roster，寫入是資料庫 roster_move 的單一交易（#104）。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const body = await request.json()
  const { errorResponse, userId } = await requireSelf(body.managerId)
  if (errorResponse) return errorResponse
  return moveRoster(leagueId, { ...body, managerId: userId })
}, { label: 'league/roster/move' })
