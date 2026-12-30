import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getLeaderboard } from '@/lib/server/domains/rating'

// GET：全站積分排行（#484 PR 7）。需要登入（排行頁在登入後的網站裡，名稱是帳號顯示名稱）。
// 參數：tier（可選，bronze／silver／gold／platinum／diamond）、page（從 1 起）、pageSize（預設 50、最多 100）。
// 回 { success, hasData, total, listTotal, page, pageSize, pages, hasMore, tier,
//      players: [{ rank, name, rating, games, tier, delta_last, isMe }],
//      me: { provisional, rank?, percentile?, rating, games, tier, hidden, delta_last },
//      privacy: { available } }。不回傳 manager_id、email 或任何其他帳號欄位；名次與前 N% 含隱藏的玩家（見 ratingLeaderboard.js）。
// 快取：不快取（private, no-store）。回應含「我的名次」、isMe 與自己的隱藏設定，但網址不含身分：
//   同一個瀏覽器換帳號登入時，瀏覽器快取只看網址，會把前一個人的名次給下一個人（審查時在 Chrome 重現）；
//   改完「不在排行榜顯示」後切換篩選或頁數，也可能拿到舊的設定。前端也一律用 cache: 'no-store' 讀。
export const GET = withApi(async (request, _context, { userId }) => {
  const q = new URL(request.url).searchParams
  const body = await getLeaderboard(userId, { tier: q.get('tier') ?? undefined, page: q.get('page') ?? undefined, pageSize: q.get('pageSize') ?? undefined })
  return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
}, { access: 'session', label: 'ratings/leaderboard GET', fallback: '伺服器發生錯誤' })
