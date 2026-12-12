import { NextResponse } from 'next/server'
import { requireSelf } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { changePassword, setSessionCookie } from '@/lib/server/password'

// 改密碼（個人頁與首次登入強制改密碼共用）。
// 一般帳號必須帶 currentPassword；must_change_password 的帳號可以不帶。
// 成功後這個裝置維持登入（換發新 session），其他裝置的舊登入失效。
export const PUT = withApi(async (request) => {
  const body = await request.json()
  const { errorResponse, userId } = await requireSelf(body?.user_id)
  if (errorResponse) return errorResponse

  const { session } = await changePassword({ userId, currentPassword: body?.currentPassword, newPassword: body?.newPassword })
  return setSessionCookie(
    NextResponse.json({ success: true, ok: true, message: '密碼已更新，其他裝置需要重新登入' }),
    session,
  )
}, { label: 'user/password' })
