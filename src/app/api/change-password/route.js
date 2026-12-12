import { NextResponse } from 'next/server'
import { requireSelf } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { changePassword, setSessionCookie } from '@/lib/server/password'

// 轉接用：舊的呼叫端（POST + newPassword）改走同一個實作，等前端確認都改用 /api/user/password 後移除。
export const POST = withApi(async (request) => {
  const body = await request.json()
  const { errorResponse, userId } = await requireSelf(null)
  if (errorResponse) return errorResponse

  const { session } = await changePassword({ userId, currentPassword: body?.currentPassword, newPassword: body?.newPassword })
  return setSessionCookie(NextResponse.json({ success: true, ok: true }), session)
}, { label: 'change-password' })
