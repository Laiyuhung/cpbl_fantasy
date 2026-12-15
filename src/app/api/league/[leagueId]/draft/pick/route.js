import { withApi } from '@/lib/server/handler'
import { requireSelf } from '@/lib/server/auth'
import { makePick } from '@/lib/server/domains/draft'

// 選人：輪到誰、是否已被選走、外籍上限等規則由資料庫 draft_make_pick 在同一個交易內檢查（#113）。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { managerId: claimed, playerId } = await request.json()
  const { errorResponse, userId } = await requireSelf(claimed)
  if (errorResponse) return errorResponse
  return makePick(leagueId, userId, playerId)
}, { label: 'draft/pick' })
