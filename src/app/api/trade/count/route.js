import { requireSelf } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { parseQuery } from '@/lib/server/validate'
import { countActiveTrades } from '@/lib/server/domains/trade'

export const GET = withApi(async (request) => {
  const { league_id, manager_id } = parseQuery(request.url, {
    league_id: { type: 'uuid', label: '聯盟編號' },
    manager_id: { type: 'uuid', label: '玩家編號', required: false },
  })
  const { errorResponse, userId } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse
  return countActiveTrades(league_id, userId)
})
