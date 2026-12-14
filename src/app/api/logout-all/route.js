import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { requireSelf } from '@/lib/server/auth'
import { withApi, ApiError } from '@/lib/server/handler'
import { setSessionCookie } from '@/lib/server/password'
import { issueSession, passwordVersion, rememberSessionVersion } from '@/lib/shared/session'

// 登出其他所有裝置（#132）：session 世代加 1，所有已簽發的 session 立刻失效（含被複製出去的 cookie）；
// 這個裝置換發一個新的，維持登入。其他 server instance 最多 30 秒後同步（驗證結果的記憶體快取）。
export const POST = withApi(async () => {
  const { errorResponse, userId } = await requireSelf()
  if (errorResponse) return errorResponse

  const { data: epoch, error } = await supabase.rpc('bump_session_epoch', { p_manager_id: userId })
  if (error) throw error
  if (typeof epoch !== 'number') throw new ApiError(404, '找不到這個使用者')

  const { data: manager, error: readError } = await supabase.from('managers').select('password').eq('manager_id', userId).single()
  if (readError || !manager) throw readError || new ApiError(404, '找不到這個使用者')
  const version = await passwordVersion(manager.password)
  rememberSessionVersion(userId, version, epoch)

  return setSessionCookie(
    NextResponse.json({ success: true, message: '已登出其他所有裝置，這個裝置維持登入' }),
    await issueSession(userId, version, epoch),
  )
}, { label: 'logout-all' })
