import { withApi } from '@/lib/server/handler'
import { assertSelf } from '@/lib/server/auth'
import { parseBody } from '@/lib/server/validate'
import { addDrop } from '@/lib/server/domains/roster'

// 加人（可附帶丟人）。實際的驗證與寫入在 domains/roster（ownership POST 共用同一份）。
// 錯誤訊息沿用流程原本的：缺加入的球員 →「缺少必要欄位」，球員編號不是 UUID →「找不到這位球員」（#271）
export const POST = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  const { managerId: claimed, addPlayerId, dropPlayerId, targetSlot, requestId } = parseBody(await request.json(), {
    managerId: { type: 'string', label: '玩家編號', required: false, max: 100 },
    addPlayerId: { type: 'uuid', label: '球員編號', missing: '缺少必要欄位', invalid: '找不到這位球員' },
    dropPlayerId: { type: 'uuid', label: '球員編號', required: false, invalid: '找不到這位球員' },
    targetSlot: { type: 'string', label: '格位', required: false, max: 10 },
    // 冪等鍵（#382）：同一個動作逾時／斷線後重送要帶同一個 id
    requestId: { type: 'uuid', label: '請求編號', required: false, invalid: '請求編號格式不正確' },
  })
  assertSelf(userId, claimed)
  return addDrop({ leagueId, managerId: userId, addPlayerId, dropPlayerId, requestedSlot: targetSlot, requestId: requestId || null })
}, { access: 'leagueMember', label: 'league/transaction/add-drop' })
