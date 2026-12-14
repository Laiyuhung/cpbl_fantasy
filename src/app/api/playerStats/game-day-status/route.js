import { NextResponse } from 'next/server'
import { getGameDayStatus, taiwanDate } from '@/lib/server/gameDayStatus'
import { friendlyError } from '@/lib/shared/apiError'

// 某一天的「未上場」名單：球隊已登錄當天比賽數據、但沒有數據的一軍球員。見 src/lib/server/gameDayStatus.js。
// 只回傳球員 ID 與球隊，不含個人資料，和其他球員數據 API 一樣不需要登入以外的權限。
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url)
    const date = searchParams.get('date') || taiwanDate()
    const status = await getGameDayStatus(date)
    return NextResponse.json({ success: true, ...status })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, '發生未預期的錯誤') }, { status: 500 })
  }
}
