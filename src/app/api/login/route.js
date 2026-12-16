import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { verifyPassword, verifyDummy, rehashIfNeeded } from '@/lib/server/passwordHash'
import { issueSession, passwordVersion, rememberSessionVersion, sessionCookieOptions, USER_COOKIE, SESSION_COOKIE } from '@/lib/shared/session'
import { sessionEpochOf } from '@/lib/server/sessionEpoch'
import { clientIp, loginLockedUntil, recordLoginFailure, clearLoginFailures, issueUnlockToken, LOGIN_LOCKED_MESSAGE } from '@/lib/server/loginRateLimit'
import { findManagerByEmail } from '@/lib/server/managerByEmail'
import { sendLoginUnlockEmail } from '@/lib/server/email'

export async function POST(request) {
  let body
  try { body = await request.json() } catch { body = null }
  if (!body || typeof body !== 'object' || typeof body.email !== 'string' || typeof body.password !== 'string') {
    return NextResponse.json({ success: false, error: '請求格式錯誤' }, { status: 400 })
  }
  const { email, password } = body
  const ip = clientIp(request)

  // 失敗次數太多：先擋下（連密碼都不驗，也不查帳號是否存在）
  const lockedUntil = await loginLockedUntil(email, ip)
  if (lockedUntil && lockedUntil > new Date()) {
    const retryAfter = Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000))
    return NextResponse.json({ success: false, error: LOGIN_LOCKED_MESSAGE, code: 'LOGIN_LOCKED' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } })
  }

  // First get the user by email
  const cols = 'manager_id, name, email_address, password, must_change_password, email_verified'
  // 不分大小寫找帳號（新註冊的信箱存小寫，舊帳號可能有大寫）
  const { data, error } = await findManagerByEmail(supabase, email, cols)

  if (error || !data) {
    // 帳號不存在也做一次密碼比對，回應時間才不會比「密碼錯誤」短，無法從時間差判斷信箱有沒有註冊
    await verifyDummy(String(password ?? ''))
    await recordLoginFailure(email, ip)
    return NextResponse.json({ success: false, error: '帳號或密碼錯誤' }, { status: 401 })
  }

  // 先驗證密碼：密碼不對一律回「帳號或密碼錯誤」，避免有人不用密碼就能探測某個信箱有沒有註冊
  const passwordMatch = await verifyPassword(password, data.password)
  if (!passwordMatch) {
    const { emailLockedNow } = await recordLoginFailure(email, ip)
    // 這次輸錯剛好把信箱鎖住 → 寄解鎖信給帳號本人（每個帳號每小時最多一封；寄信失敗不影響回應）
    if (emailLockedNow) {
      try {
        const token = await issueUnlockToken(email)
        if (token) {
          const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpbl-fantasy.cpblfantasy.workers.dev'
          await sendLoginUnlockEmail(data.email_address, data.name, `${baseUrl}/unlock-login?token=${token}`)
        }
      } catch (e) { console.error('Login unlock email failed:', e) }
    }
    return NextResponse.json({ success: false, error: '帳號或密碼錯誤' }, { status: 401 })
  }

  // 舊帳號的 bcrypt 雜湊：這次密碼對了，順便換成 PBKDF2（#353），之後登入就不必再跑很耗 CPU 的 bcrypt。
  // 換新時保留原本的密碼版本，下面算出的 session 版本不變，其他裝置不會被登出；寫入失敗不影響這次登入。
  await rehashIfNeeded(password, data.password, (oldHash, newHash) =>
    supabase.from('managers').update({ password: newHash }).eq('manager_id', data.manager_id).eq('password', oldHash))

  // 密碼正確但尚未完成信箱驗證（code 供前端判斷顯示「重新寄送驗證信」按鈕）
  if (!data.email_verified) {
    return NextResponse.json({ success: false, error: '請先完成信箱驗證再登入', code: 'EMAIL_NOT_VERIFIED' }, { status: 403 })
  }

  await clearLoginFailures(email)
  const sessionVer = await passwordVersion(data.password)
  const sessionEpoch = await sessionEpochOf(data.manager_id)
  rememberSessionVersion(String(data.manager_id), sessionVer, sessionEpoch)
  const response = NextResponse.json({ success: true,
    id: data.manager_id,
    duration: 123,
    must_change_password: !!data.must_change_password
  })
  // user_id：前端有頁面用 document.cookie 讀取，所以不能設 httpOnly
  response.cookies.set(USER_COOKIE, String(data.manager_id), sessionCookieOptions({ httpOnly: false }))
  // session：user_id 的伺服器簽章（含簽發時間與 session 世代，半年到期，#131／#132），前端讀不到也偽造不了；middleware 會驗證兩者相符
  response.cookies.set(SESSION_COOKIE, await issueSession(String(data.manager_id), sessionVer, sessionEpoch), sessionCookieOptions({ httpOnly: true }))

  return response
}
