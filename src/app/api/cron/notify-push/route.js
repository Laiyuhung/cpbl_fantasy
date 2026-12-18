import { requireCronSecret } from '@/lib/server/cronAuth'
import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { drainPendingPushes } from '@/lib/server/push'
import { friendlyError } from '@/lib/shared/apiError'

// 兩種喚起方式打同一個端點：①資料庫在「產生通知的交易提交之後」立刻喚起（trg_notify_push_wake，#387）；②每分鐘 notify_push_tick() 當備援（有未推播的通知才呼叫）。
// 把還沒推播的通知送到使用者的手機／電腦；同一個執行個體同時進來多個喚起時只跑一輪（排空＋必要時補一輪），見 push.js 的 drainPendingPushes。
// 不是公開 API：沒帶或帶錯 CPBL_INGEST_SECRET 一律 401。

export async function GET(request) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  try {
    const result = await drainPendingPushes(supabaseAdmin)
    return NextResponse.json({ success: true, ...result })
  } catch (e) {
    return NextResponse.json({ success: false, error: friendlyError(e, '推播失敗', true) }, { status: 500 })
  }
}
