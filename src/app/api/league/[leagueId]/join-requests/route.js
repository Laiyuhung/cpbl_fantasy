import { withApi } from '@/lib/server/handler'
import { listJoinRequests, decideJoinRequest } from '@/lib/server/domains/membership'

// 加入審核：聯盟的管理員與共同管理員（所有管理員）都可以看申請、核准或拒絕；網站管理員也可以代為審核。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  return listJoinRequests(leagueId)
}, { access: 'leagueAdminOrSiteAdmin', label: 'league/join-requests GET' })

// body: { request_id, action: 'approve' | 'reject' }
export const POST = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  return decideJoinRequest(leagueId, userId, await request.json().catch(() => ({})))
}, { access: 'leagueAdminOrSiteAdmin', label: 'league/join-requests POST' })
