import { requireSelf } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { parseBody } from '@/lib/server/validate'
import { respondToTrade } from '@/lib/server/domains/trade'

export const POST = withApi(async (request) => {
  const { trade_id, action, manager_id } = parseBody(await request.json(), {
    trade_id: { type: 'string', label: '交易編號', max: 100 },
    action: { type: 'string', label: '動作', max: 20 },
    manager_id: { type: 'uuid', label: '玩家編號', required: false },
  })
  const { errorResponse, userId } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse
  return respondToTrade(userId, { tradeId: trade_id, action })
}, { label: 'trade/respond' })
