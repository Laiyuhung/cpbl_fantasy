import { withApi, ApiError } from '@/lib/server/handler'
import { getSessionUserId } from '@/lib/server/auth'
import { getMyInvite, respondToMyInvite } from '@/lib/server/domains/membership'

// 專屬邀請頁（/invite/<邀請編號>）的 API。邀請只對「被邀請的那一個人」有效：
//   · 沒登入 → 401；邀請不存在、或不是你的 → 一律回同一個 404（不透露別人的邀請存不存在）。
//   · GET  → { invite, league, already_member, blocked_reason, inviter_name }
//   · POST { action: 'accept' | 'decline' }
async function requireUser() {
  const userId = await getSessionUserId()
  if (!userId) throw new ApiError(401, '請先登入')
  return userId
}

export const GET = withApi(async (_request, { params }) => {
  const { inviteId } = await params
  return getMyInvite(inviteId, await requireUser())
}, { label: 'invite GET', fallback: '讀取邀請失敗' })

export const POST = withApi(async (request, { params }) => {
  const { inviteId } = await params
  const userId = await requireUser()
  // 先確認邀請是自己的，再看 action（和原本的檢查順序相同，由 service 處理）
  const { action } = await request.json().catch(() => ({}))
  return respondToMyInvite(inviteId, userId, action)
}, { label: 'invite POST', fallback: '處理失敗，請稍後再試' })
