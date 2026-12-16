import { withApi } from '@/lib/server/handler'
import { assertSelf, requireLeagueReadable } from '@/lib/server/auth'
import { parseBody } from '@/lib/server/validate'
import { addPlayer, getOwnerships, dropPlayer } from '@/lib/server/domains/roster'

// 自稱的 manager_id 只用來比對是不是本人（assertSelf），所以不限定 UUID：不是本人一律 403（和以前相同）
const MANAGER_ID = { type: 'string', label: '玩家編號', required: false, max: 100 }
const MISSING_IDS = '缺少聯盟編號、球員編號或玩家編號'

// POST - 新增球員到隊伍（只加不丟）：驗證與寫入與 add-drop 共用同一份（#97）
export const POST = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  const { player_id, manager_id, position } = parseBody(await request.json(), {
    player_id: { type: 'uuid', label: '球員編號', missing: MISSING_IDS, invalid: '找不到這位球員' },
    manager_id: MANAGER_ID,
    position: { type: 'string', label: '格位', required: false, max: 10 },
  })
  assertSelf(userId, manager_id)
  return addPlayer({ leagueId, managerId: userId, playerId: player_id, position })
}, { access: 'leagueMember', label: 'league/ownership POST', fallback: '伺服器發生錯誤' })

// GET - 聯盟球員擁有權狀態。只有成員、網站管理員、公開聯盟的訪客能看（#69）；缺聯盟編號由 loader 回 400
// 公開聯盟的訪客也能讀，所以不是 access: 'leagueMember'，在這裡用 requireLeagueReadable
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  if (leagueId) {
    const { errorResponse } = await requireLeagueReadable(leagueId)
    if (errorResponse) return errorResponse
  }
  return Response.json(await getOwnerships(leagueId))
}, { label: 'league/ownership GET', fallback: '伺服器發生錯誤' })

// DELETE - 釋出球員（設為 Waiver 或直接刪除）
export const DELETE = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  const { player_id, manager_id } = parseBody(await request.json(), {
    player_id: { type: 'uuid', label: '球員編號', missing: MISSING_IDS },
    manager_id: MANAGER_ID,
  })
  assertSelf(userId, manager_id)
  return dropPlayer({ leagueId, managerId: userId, playerId: player_id, hideTest: new URL(request.url).searchParams.get('hide_test') === '1' })
}, { access: 'leagueMember', label: 'league/ownership DELETE', fallback: '伺服器發生錯誤' })
