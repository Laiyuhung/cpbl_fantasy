import { NextResponse } from 'next/server'
import { consumeUnlockToken } from '@/lib/server/loginRateLimit'

// 登入鎖定的解鎖：用解鎖信裡的 token 解除這個信箱的鎖定。token 1 小時內有效、只能用一次。
export async function POST(request) {
  try {
    const { token } = await request.json()
    const ok = await consumeUnlockToken(token)
    if (!ok) return NextResponse.json({ success: false, error: '解鎖連結無效或已過期（15 分鐘後鎖定也會自動解除）' }, { status: 400 })
    return NextResponse.json({ success: true, ok: true })
  } catch {
    return NextResponse.json({ success: false, error: '解鎖失敗，請稍後再試' }, { status: 500 })
  }
}
