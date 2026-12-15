import { withApi } from '@/lib/server/handler'
import { requireLeagueAdminOrSite } from '@/lib/server/auth'
import { listInvites, manageInvites } from '@/lib/server/domains/membership'

// 聯盟邀請的管理（管理員／共同管理員／網站管理員）。
//   GET   → { pending, candidates, max_teams, member_count }（candidates＝續開來源聯盟成員中還沒加入、也還沒被邀請的人）
//   POST  { action: 'invite', manager_ids } 邀請續開來源成員　{ action: 'invite_by', identifier } 用信箱或使用者 ID 邀請
//         { action: 'remind', invite_id } 再提醒（同一筆 6 小時一次）　{ action: 'cancel', invite_id } 取消還沒接受的邀請
// 邀請會先占一個席位（成員 + 邀請中 ≤ 隊伍數上限）。規則在 domains/membership。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  const auth = await requireLeagueAdminOrSite(leagueId)
  if (auth.errorResponse) return auth.errorResponse
  return listInvites(leagueId)
}, { label: 'invites GET', fallback: '讀取邀請失敗' })

export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const auth = await requireLeagueAdminOrSite(leagueId)
  if (auth.errorResponse) return auth.errorResponse
  return manageInvites(leagueId, auth.userId, await request.json().catch(() => ({})))
}, { label: 'invites POST', fallback: '邀請失敗' })
