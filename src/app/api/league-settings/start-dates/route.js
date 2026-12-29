import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { loadStartScoringOptions } from '@/lib/shared/startScoringOptions'
import { createCutoff, createClosedMessage } from '@/lib/shared/createCutoff'
import { friendlyError } from '@/lib/shared/apiError'

// 建立／編輯聯盟時，「開始計分日」可以選哪些日期（目標賽季對戰週的前 4 週，取自 schedule_week）。公開資料。
//   isTest：目前用的是測試賽季（supabase/sim 產生的資料，清除後會自動回到真正的賽季）。
//   playoffsStartOptions：只有測試賽季有（真正賽季的季後賽開始日可選範圍還沒定，是空陣列）。
//   closed／cutoffDate／lastOptionDate／daysLeft／pastLastOption／closedMessage（#507）：
//     closed＝建立與續開是否已截止（最晚可選開始計分日的前 5 天起）；pastLastOption＝已過最晚可選日（加入公開聯盟入口用）。
//     這支是公開資料，不知道是不是網站管理員；管理員不受截止限制，由伺服器端在建立／續開時另外判斷。
export async function GET() {
  try {
    const info = await loadStartScoringOptions(supabaseAdmin)
    const cutoff = createCutoff({ options: info.options })
    return NextResponse.json({
      success: true,
      ...info,
      closed: cutoff.closed,
      pastLastOption: cutoff.pastLastOption,
      cutoffDate: cutoff.cutoffDate,
      lastOptionDate: cutoff.lastOptionDate,
      daysLeft: cutoff.daysLeft,
      closedReason: cutoff.reason,
      closedMessage: cutoff.closed ? createClosedMessage(cutoff) : '',
    })
  } catch (err) {
    console.error('[league-settings/start-dates]', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取開始計分日失敗') }, { status: 500 })
  }
}
