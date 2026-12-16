import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getPlayerRankings } from '@/lib/server/domains/standings'
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season'

// 聯盟球員排行榜（依聯盟設定的計分項目，把各項 Z 分數加總）。
// 計算與快取都在 src/lib/server/domains/standings/playerRanks.js（伺服器記憶體快取 2 分鐘，資料分頁抓取、失敗自動重試）。
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueReadable(leagueId)
  if (errorResponse) return errorResponse
  const timeWindow = new URL(request.url).searchParams.get('time_window') || DEFAULT_TIME_WINDOW
  return NextResponse.json(await getPlayerRankings(leagueId, timeWindow))
}, { label: 'league/rankings' })
