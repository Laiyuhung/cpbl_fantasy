import { withApi } from '@/lib/server/handler'
import { assertSelf } from '@/lib/server/auth'
import { parseBody } from '@/lib/server/validate'
import { moveRoster } from '@/lib/server/domains/roster'

// 移動名單位置（交換／換到 BN、NA）。規則在 domains/roster，寫入是資料庫 roster_move 的單一交易（#104）。
// 缺欄位的訊息沿用原本的「缺少必要欄位」
const REQUIRED = { missing: '缺少必要欄位' }
export const POST = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  const { managerId, ...move } = parseBody(await request.json(), {
    managerId: { type: 'string', label: '玩家編號', required: false, max: 100 },
    playerId: { type: 'uuid', label: '球員編號', ...REQUIRED },
    targetPosition: { type: 'string', label: '目標位置', max: 10, ...REQUIRED },
    currentPosition: { type: 'string', label: '目前位置', required: false, max: 10 },
    gameDate: { type: 'date', label: '日期', ...REQUIRED },
    swapWithPlayerId: { type: 'uuid', label: '交換的球員編號', required: false },
  })
  assertSelf(userId, managerId)
  return moveRoster(leagueId, { ...move, managerId: userId })
}, { access: 'leagueMember', label: 'league/roster/move' })
