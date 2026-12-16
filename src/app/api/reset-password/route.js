import { NextResponse } from 'next/server'
import { newToken, hashToken, isTokenFormat } from '@/lib/server/emailToken'
import { hashPassword } from '@/lib/server/passwordHash'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 用重設連結裡的 token 設定新密碼。token 1 小時內有效、只能用一次；成功後舊密碼立刻失效。
const RESET_TOKEN_PREFIX = 'pwreset:'

export async function POST(request) {
  try {
    const { token, password } = await request.json()
    if (!token || typeof token !== 'string' || !isTokenFormat(token)) {
      return NextResponse.json({ success: false, error: '重設連結無效或已過期，請重新申請' }, { status: 400 })
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      return NextResponse.json({ success: false, error: '密碼長度至少需要 6 個字元' }, { status: 400 })
    }

    const { data: user } = await supabaseAdmin
      .from('managers')
      .select('manager_id, verification_token_expires')
      .eq('verification_token', RESET_TOKEN_PREFIX + hashToken(token))
      .maybeSingle()

    if (!user || !user.verification_token_expires || new Date(user.verification_token_expires) < new Date()) {
      return NextResponse.json({ success: false, error: '重設連結無效或已過期，請重新申請' }, { status: 400 })
    }

    const hashed = await hashPassword(password)
    // 條件式更新：同一個 token 同時被用兩次，只有一次會成功
    const { data: updated, error } = await supabaseAdmin
      .from('managers')
      .update({
        password: hashed,
        must_change_password: false,
        email_verified: true, // 能收到重設信，代表這個信箱是本人的
        verification_token: null,
        verification_token_expires: null,
      })
      .eq('manager_id', user.manager_id)
      .eq('verification_token', RESET_TOKEN_PREFIX + hashToken(token))
      .select('manager_id')

    if (error || !updated || updated.length === 0) {
      return NextResponse.json({ success: false, error: '重設連結無效或已過期，請重新申請' }, { status: 400 })
    }
    return NextResponse.json({ success: true, ok: true })
  } catch (e) {
    console.error('Reset password error:', e)
    return NextResponse.json({ success: false, error: '伺服器發生錯誤，請稍後再試' }, { status: 500 })
  }
}
