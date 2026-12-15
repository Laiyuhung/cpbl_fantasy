import { withApi, ApiError } from '@/lib/server/handler'
import { requireSelfInLeague, requireLeagueReadable } from '@/lib/server/auth'
import { addPlayer, getOwnerships, dropPlayer } from '@/lib/server/domains/roster'

// POST - 新增球員到隊伍（只加不丟）：驗證與寫入與 add-drop 共用同一份（#97）
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { player_id, manager_id, position } = await request.json()
  const { errorResponse, userId } = await requireSelfInLeague(manager_id, leagueId)
  if (errorResponse) return errorResponse
  return addPlayer({ leagueId, managerId: userId, playerId: player_id, position })
}, { label: 'league/ownership POST', fallback: '伺服器發生錯誤' })

// GET - 聯盟球員擁有權狀態。只有成員、網站管理員、公開聯盟的訪客能看（#69）；缺聯盟編號由 loader 回 400
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  if (leagueId) {
    const { errorResponse } = await requireLeagueReadable(leagueId)
    if (errorResponse) return errorResponse
  }
  return Response.json(await getOwnerships(leagueId))
}, { label: 'league/ownership GET', fallback: '伺服器發生錯誤' })

// DELETE - 釋出球員（設為 Waiver 或直接刪除）
export const DELETE = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { player_id, manager_id } = await request.json()
  const { errorResponse, userId } = await requireSelfInLeague(manager_id, leagueId)
  if (errorResponse) return errorResponse
  return dropPlayer({ leagueId, managerId: userId, playerId: player_id, hideTest: new URL(request.url).searchParams.get('hide_test') === '1' })
}, { label: 'league/ownership DELETE', fallback: '伺服器發生錯誤' })
