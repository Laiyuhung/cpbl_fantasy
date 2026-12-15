import { requireSelf } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { parseBody } from '@/lib/server/validate'
import { vetoTrade } from '@/lib/server/domains/trade'

export const POST = withApi(async (req) => {
  const { trade_id, manager_id } = parseBody(await req.json(), {
    trade_id: { type: 'string', label: '交易編號', max: 100 },
    manager_id: { type: 'uuid', label: '玩家編號', required: false },
  })
  const { errorResponse, userId } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse
  return vetoTrade(userId, { tradeId: trade_id })
}, { label: 'trade/veto' })
