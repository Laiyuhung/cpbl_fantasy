import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { loadStartScoringOptions } from '@/lib/shared/startScoringOptions'
import { friendlyError } from '@/lib/shared/apiError'

// 建立／編輯聯盟時，「開始計分日」可以選哪些日期（目標賽季對戰週的前 4 週，取自 schedule_week）。公開資料。
//   isTest：目前用的是測試賽季（supabase/sim 產生的資料，清除後會自動回到真正的賽季）。
//   playoffsStartOptions：只有測試賽季有（真正賽季的季後賽開始日可選範圍還沒定，是空陣列）。
export async function GET() {
  try {
    const info = await loadStartScoringOptions(supabaseAdmin)
    return NextResponse.json({ success: true, ...info })
  } catch (err) {
    console.error('[league-settings/start-dates]', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取開始計分日失敗') }, { status: 500 })
  }
}
