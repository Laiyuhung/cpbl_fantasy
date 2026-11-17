import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'
import bcrypt from 'bcrypt'
import { signUserId, USER_COOKIE, SESSION_COOKIE } from '@/lib/session'

export async function POST(request) {
  const { email, password } = await request.json()

  // First get the user by email
  const { data, error } = await supabase
    .from('managers')
    .select('manager_id, password, must_change_password, email_verified')
    .eq('email_address', email)
    .single()

  if (error || !data) {
    return NextResponse.json({ error: '帳號或密碼錯誤' }, { status: 401 })
  }

  // 先驗證密碼：密碼不對一律回「帳號或密碼錯誤」，避免有人不用密碼就能探測某個信箱有沒有註冊
  const passwordMatch = await bcrypt.compare(password, data.password)
  if (!passwordMatch) {
    return NextResponse.json({ error: '帳號或密碼錯誤' }, { status: 401 })
  }

  // 密碼正確但尚未完成信箱驗證（code 供前端判斷顯示「重新寄送驗證信」按鈕）
  if (!data.email_verified) {
    return NextResponse.json({ error: '請先完成信箱驗證再登入', code: 'EMAIL_NOT_VERIFIED' }, { status: 403 })
  }

  const response = NextResponse.json({
    id: data.manager_id,
    duration: 123,
    must_change_password: !!data.must_change_password
  })
  const cookieOptions = {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    secure: process.env.NODE_ENV === 'production', // 正式環境只透過 HTTPS(TLS) 傳送
    sameSite: 'lax', // 擋掉跨站請求夾帶 cookie（CSRF）
  }
  // user_id：前端有頁面用 document.cookie 讀取，所以不能設 httpOnly
  response.cookies.set(USER_COOKIE, String(data.manager_id), { ...cookieOptions, httpOnly: false })
  // session：user_id 的伺服器簽章，前端讀不到也偽造不了；middleware 會驗證兩者相符
  response.cookies.set(SESSION_COOKIE, await signUserId(String(data.manager_id)), { ...cookieOptions, httpOnly: true })

  return response
}
