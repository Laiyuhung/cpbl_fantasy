import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { flushPendingPushes } from '@/lib/server/push'
import { friendlyError } from '@/lib/shared/apiError'

// 排程入口（資料庫 notify_push_tick() 每分鐘檢查，有未推播的通知才會呼叫）：把還沒推播的通知送到使用者的手機／電腦。
// 不是公開 API：沒帶或帶錯 CPBL_INGEST_SECRET 一律 401。
export const maxDuration = 30

export async function GET(request) {
  const secret = process.env.CPBL_INGEST_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: '未授權' }, { status: 401 })
  }
  try {
    const result = await flushPendingPushes(supabaseAdmin)
    return NextResponse.json({ success: true, ...result })
  } catch (e) {
    return NextResponse.json({ success: false, error: friendlyError(e, '推播失敗', true) }, { status: 500 })
  }
}
