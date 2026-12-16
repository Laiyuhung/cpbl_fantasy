import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getRecentGames } from '@/lib/server/domains/player'

// 球員近期比賽。?player_id=、?team=、?type=pitcher|batter、?league_id=（積分制聯盟加上 FP）。不需要登入。
// 回傳整包（success 由資料本身決定），所以不用 withApi 的 { success: true } 包裝。
export const GET = withApi(async (request) => {
  const { searchParams } = new URL(request.url)
  return NextResponse.json(await getRecentGames({
    playerId: searchParams.get('player_id'),
    rawTeam: searchParams.get('team'),
    type: searchParams.get('type'), // 'pitcher' or 'batter'
    leagueId: searchParams.get('league_id'),
  }))
}, { label: 'playerStats/recent-games', fallback: '伺服器發生錯誤' })
