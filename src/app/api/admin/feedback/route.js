import supabase from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { listAll, reply } from '@/lib/server/feedback'

// 網站管理員：看所有反映、回覆（回覆會通知該玩家；可再次回覆修改，會再通知一次）
//   GET  ?status=all|open|answered → { tickets }
//   POST { id, reply } → { ticket }
export const GET = withApi(async (request) => {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const status = new URL(request.url).searchParams.get('status') || 'all'
  return { tickets: await listAll(supabase, { status }) }
}, { label: 'admin feedback GET' })

export const POST = withApi(async (request) => {
  const { userId, errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const body = await request.json().catch(() => null)
  return { ticket: await reply(supabase, userId, body) }
}, { label: 'admin feedback POST' })
