import supabase from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'
import { withApi, ApiError } from '@/lib/server/handler'
import { listMine, submit } from '@/lib/server/feedback'

// 玩家的意見反映（只能看自己的、只能以自己的身分送）
//   GET  → { tickets, used_today, daily_limit, remaining_today }
//   POST { subject, body } → { ticket }；每人每天（台灣時間）最多 5 則
async function needUser() {
  const userId = await getSessionUserId()
  if (!userId) throw new ApiError(401, '請先登入')
  return userId
}

export const GET = withApi(async () => listMine(supabase, await needUser()), { label: 'feedback GET' })

export const POST = withApi(async (request) => {
  const userId = await needUser()
  const body = await request.json().catch(() => null)
  const ticket = await submit(supabase, userId, body)
  return { ticket }
}, { label: 'feedback POST' })
