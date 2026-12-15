import { withApi } from '@/lib/server/handler'
import { listFeedback, replyFeedback } from '@/lib/server/domains/adminContent'

// 網站管理員：看所有反映、回覆（回覆會通知該玩家；可再次回覆修改，會再通知一次）
//   GET  ?status=all|open|answered → { tickets }
//   POST { id, reply } → { ticket }
export const GET = withApi(async (request) => {
  return listFeedback(new URL(request.url).searchParams.get('status') || 'all')
}, { access: 'siteAdmin', label: 'admin feedback GET' })

export const POST = withApi(async (request, _ctx, { userId }) => {
  const body = await request.json().catch(() => null)
  return replyFeedback(userId, body)
}, { access: 'siteAdmin', label: 'admin feedback POST' })
