import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/auth'
import supabase from '@/lib/supabaseServer'
import bcrypt from 'bcryptjs'
import { signUserId, passwordVersion, rememberSessionVersion, SESSION_COOKIE } from '@/lib/session'

export async function POST(request) {
  try {
    const user_id = await getSessionUserId()

    if (!user_id) {
      return NextResponse.json({ error: '請先登入' }, { status: 401 })
    }

    const { newPassword } = await request.json()
    if (!newPassword) {
      return NextResponse.json({ error: '缺少必要參數' }, { status: 400 })
    }

    if (String(newPassword).length < 6) {
      return NextResponse.json({ error: '密碼長度至少需要 6 個字元' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('managers')
      .select('manager_id, password')
      .eq('manager_id', user_id)
      .single()

    if (error || !data) {
      return NextResponse.json({ error: '使用者不存在' }, { status: 404 })
    }

    // 避免新密碼跟現有密碼一樣
    const sameAsOld = await bcrypt.compare(newPassword, data.password)
    if (sameAsOld) {
      return NextResponse.json({ error: '新密碼不能與目前密碼相同' }, { status: 400 })
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10)

    const { error: updErr } = await supabase
      .from('managers')
      .update({ password: hashedPassword, must_change_password: false })
      .eq('manager_id', user_id)

    if (updErr) {
      return NextResponse.json({ error: '更新密碼失敗，請稍後再試' }, { status: 500 })
    }

    // 密碼版本變了，所有裝置上舊的登入都失效；這個裝置換發新的 session，不用重新登入
    const ver = await passwordVersion(hashedPassword)
    rememberSessionVersion(user_id, ver)
    const response = NextResponse.json({ ok: true })
    response.cookies.set(SESSION_COOKIE, await signUserId(user_id, ver), {
      path: '/', maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', httpOnly: true,
    })
    return response
  } catch (e) {
    console.error('Change password error:', e)
    return NextResponse.json({ error: '伺服器發生錯誤，請稍後再試' }, { status: 500 })
  }
}
