import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { loadPreviewWeeks } from '@/lib/shared/startScoringOptions'
import { friendlyError } from '@/lib/shared/apiError'

// 賽季每週的日期表（公開資料，建立／編輯聯盟時用來預覽賽程）：舊的 schedule_date（2026 與模擬週次）＋ schedule_week 的對戰週（2027 起）。
export async function GET() {
  try {
    const data = await loadPreviewWeeks(supabaseAdmin)
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'public, max-age=300' } })
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })
  }
}
