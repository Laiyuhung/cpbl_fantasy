import { withApi } from '@/lib/server/handler'
import { requireLeagueMember } from '@/lib/server/auth'
import { getInviteLink } from '@/lib/server/domains/membership'

// 取得「今天」的邀請連結（邀請碼每天依台灣日期自動換一組）。
// 誰能取得：聯盟設定「邀請權限」= Commissioner Only → 管理員／共同管理員（網站管理員也可以）；Managers can invite → 所有成員。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  const { errorResponse, role, isSiteAdmin } = await requireLeagueMember(leagueId, { withAdminFlag: true })
  if (errorResponse) return errorResponse
  const link = await getInviteLink(leagueId, { role, isSiteAdmin })
  return Response.json({ success: true, ...link }, { headers: { 'Cache-Control': 'no-store' } })
}, { label: 'league/invite' })
