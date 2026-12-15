import { withApi } from '@/lib/server/handler'
import { requireSelf } from '@/lib/server/auth'
import { joinLeague, getJoinStatus } from '@/lib/server/domains/membership'

// 加入聯盟有兩條路：① 邀請連結（帶 code，每天換一組，直接加入）；② 公開加入（聯盟設為公開，可能需管理員審核）；
// ③ 管理員直接邀請（league_invites）：有待處理的邀請就直接加入，也可以婉拒（action: 'decline'）。
// 規則在 domains/membership。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const body = await request.json()
  const { errorResponse, userId } = await requireSelf(body.manager_id)
  if (errorResponse) return errorResponse
  return joinLeague(leagueId, userId, body)
}, { label: 'league/join', fallback: '伺服器發生錯誤' })

// 我在這個聯盟有沒有待審核的加入申請（加入頁顯示「等待審核中」用）
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const searchParams = new URL(request.url).searchParams
  const { errorResponse, userId } = await requireSelf(searchParams.get('manager_id'))
  if (errorResponse) return errorResponse
  return getJoinStatus(leagueId, userId, searchParams.get('code'))
}, { label: 'league/join GET' })
