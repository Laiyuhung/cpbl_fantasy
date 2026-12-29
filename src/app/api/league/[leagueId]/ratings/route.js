import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getLeagueRatings } from '@/lib/server/domains/rating'

// GET：聯盟內的玩家積分排行（#484 PR 6）。回 { success, hasData, isTestLeague, players: [{ manager_id, nickname, rating, games, tier, rank, delta_last }] }。
// 權限與 /api/league/[id] 相同：成員、網站管理員、公開聯盟、被邀請的人可讀。
// 快取：積分每天只在 01:10（台灣）結算一次，所以允許瀏覽器短暫快取 60 秒（private：內容依權限而定，不給共用快取），
// 換頁再回來不必每次重打；不論 rating_enabled 開關為何都可讀，沒有資料就是 hasData: false（前端顯示空狀態）。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueReadable(leagueId, { allowInvited: true })
  if (errorResponse) return errorResponse
  return NextResponse.json(await getLeagueRatings(leagueId), {
    headers: { 'Cache-Control': 'private, max-age=60' },
  })
}, { label: 'league ratings GET', fallback: '伺服器發生錯誤' })
