import { withApi } from '@/lib/server/handler'
import { requireSelfInLeague } from '@/lib/server/auth'
import { addDrop } from '@/lib/server/domains/roster'

// 加人（可附帶丟人）。實際的驗證與寫入在 domains/roster（ownership POST 共用同一份）。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { managerId: claimed, addPlayerId, dropPlayerId, targetSlot } = await request.json()
  const { errorResponse, userId } = await requireSelfInLeague(claimed, leagueId)
  if (errorResponse) return errorResponse
  return addDrop({ leagueId, managerId: userId, addPlayerId, dropPlayerId, requestedSlot: targetSlot })
}, { label: 'league/transaction/add-drop' })
