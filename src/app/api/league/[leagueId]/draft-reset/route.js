import { withApi } from '@/lib/server/handler'
import { requireLeagueRole, requireLeagueReadable } from '@/lib/server/auth'
import { getDraftResetState, resetDraftTime } from '@/lib/server/domains/draft'

// GET：這個聯盟的選秀時間是否被重置、需要重新設定
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueReadable(leagueId)
  if (errorResponse) return errorResponse
  return getDraftResetState(leagueId)
}, { label: 'league/draft-reset GET' })

// POST：重新設定選秀時間（只有聯盟的主委／副主委），設定後移除重置紀錄
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { newDraftTime } = await request.json()
  const { errorResponse } = await requireLeagueRole(leagueId)
  if (errorResponse) return errorResponse
  return resetDraftTime(leagueId, newDraftTime)
}, { label: 'league/draft-reset POST' })
