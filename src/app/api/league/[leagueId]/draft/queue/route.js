import { withApi } from '@/lib/server/handler'
import { requireSelf, requireSelfInLeague } from '@/lib/server/auth'
import { getQueue, addToQueue, reorderQueue, removeFromQueue } from '@/lib/server/domains/draft'

// 選秀待選清單（只能操作自己的）
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { errorResponse, userId } = await requireSelfInLeague(new URL(request.url).searchParams.get('managerId'), leagueId)
  if (errorResponse) return errorResponse
  return getQueue(leagueId, userId)
}, { label: 'draft/queue GET' })

export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { managerId: claimed, playerId } = await request.json()
  const { errorResponse, userId } = await requireSelfInLeague(claimed, leagueId)
  if (errorResponse) return errorResponse
  return addToQueue(leagueId, userId, playerId)
}, { label: 'draft/queue POST' })

// body: { items: [{ queue_id, rank_order }] }
export const PUT = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { items } = await request.json()
  const { errorResponse, userId } = await requireSelf()
  if (errorResponse) return errorResponse
  return reorderQueue(leagueId, userId, items)
}, { label: 'draft/queue PUT' })

export const DELETE = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { queueId } = await request.json()
  const { errorResponse, userId } = await requireSelf()
  if (errorResponse) return errorResponse
  return removeFromQueue(leagueId, userId, queueId)
}, { label: 'draft/queue DELETE' })
