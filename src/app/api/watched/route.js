import { withApi } from '@/lib/server/handler'
import { requireSelf, requireSelfInLeague } from '@/lib/server/auth'
import { getWatched, watchPlayer, unwatchPlayer } from '@/lib/server/domains/roster'

// 關注名單：GET 取得　POST 加入　DELETE 移除（只能操作自己的）
export const GET = withApi(async (request) => {
  const sp = new URL(request.url).searchParams
  const leagueId = sp.get('league_id')
  const { errorResponse, userId } = await requireSelfInLeague(sp.get('manager_id'), leagueId)
  if (errorResponse) return errorResponse
  return getWatched(leagueId, userId)
}, { label: 'watched GET', fallback: '伺服器發生錯誤' })

export const POST = withApi(async (request) => {
  const body = await request.json()
  const { errorResponse, userId } = await requireSelfInLeague(body.manager_id, body.league_id)
  if (errorResponse) return errorResponse
  return watchPlayer({ ...body, manager_id: userId })
}, { label: 'watched POST', fallback: '伺服器發生錯誤' })

export const DELETE = withApi(async (request) => {
  const body = await request.json()
  const { errorResponse, userId } = await requireSelf(body.manager_id)
  if (errorResponse) return errorResponse
  return unwatchPlayer({ ...body, manager_id: userId })
}, { label: 'watched DELETE', fallback: '伺服器發生錯誤' })
