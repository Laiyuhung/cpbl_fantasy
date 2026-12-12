import { NextResponse } from 'next/server'
import { requireHistoryLeague } from '@/lib/server/history'

// 這個聯盟有沒有歷史頁可以看（給聯盟頁的「查看歷史」按鈕用，很輕量）。
// 沒登入、不是成員、還不是歷史聯盟，都回 available: false（不顯示按鈕即可，不用當成錯誤）。
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const access = await requireHistoryLeague(leagueId)
    if (access.errorResponse) return NextResponse.json({ success: true, available: false })
    return NextResponse.json({ success: true, available: true, season: access.season })
  } catch (err) {
    return NextResponse.json({ success: true, available: false })
  }
}
