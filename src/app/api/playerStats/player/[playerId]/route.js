import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getPlayerStats } from '@/lib/server/domains/player'

// 球員各時間區間的數據。?type=batter|pitcher（省略就查球員資料判斷）、?league_id=（積分制聯盟加上 fp）。不需要登入。
// 回傳整包（success 由資料本身決定），所以不用 withApi 的 { success: true } 包裝。
export const GET = withApi(async (request, { params }) => {
  const { playerId } = await params
  const { searchParams } = new URL(request.url)
  return NextResponse.json(await getPlayerStats(playerId, { type: searchParams.get('type'), leagueId: searchParams.get('league_id') }))
}, { label: 'playerStats/player', fallback: '發生未預期的錯誤' })
