import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getLeaderboard } from '@/lib/server/domains/rating'

// GET：全站積分排行（#484 PR 7）。需要登入（排行頁在登入後的網站裡，名稱是帳號顯示名稱）。
// 參數：tier（可選，bronze／silver／gold／platinum／diamond）、page（從 1 起）、pageSize（預設 50、最多 100）。
// 回 { success, hasData, total, listTotal, page, pageSize, pages, hasMore, tier,
//      players: [{ rank, name, rating, games, tier, delta_last, isMe }],
//      me: { provisional, rank?, percentile?, rating, games, tier, hidden, delta_last },
//      privacy: { available } }。不回傳 manager_id、email 或任何其他帳號欄位；名次與前 N% 含隱藏的玩家（見 ratingLeaderboard.js）。
// 快取：積分每天只在 01:10（台灣）結算一次，所以允許瀏覽器短暫快取 60 秒（private：內容含「我的名次」，不給共用快取）；
//   玩家剛改完「不在排行榜顯示」時，前端會用 cache: 'no-store' 重讀，不必等 60 秒。
export const GET = withApi(async (request, _context, { userId }) => {
  const q = new URL(request.url).searchParams
  const body = await getLeaderboard(userId, { tier: q.get('tier') ?? undefined, page: q.get('page') ?? undefined, pageSize: q.get('pageSize') ?? undefined })
  return NextResponse.json(body, { headers: { 'Cache-Control': 'private, max-age=60' } })
}, { access: 'session', label: 'ratings/leaderboard GET', fallback: '伺服器發生錯誤' })
