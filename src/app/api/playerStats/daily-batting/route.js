import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getDailyBatting } from '@/lib/server/domains/player'

// 某一天的打者成績（依球員彙總）。body：{ date, league_id, source }。不需要登入。
// 成功時回傳陣列（不是 { success, ... }，前端照這個格式讀），所以自己包 NextResponse。
export const POST = withApi(async (request) => {
  const { date, league_id: leagueId, source } = await request.json()
  return NextResponse.json(await getDailyBatting({ date, leagueId, source }))
}, { label: 'playerStats/daily-batting' })
