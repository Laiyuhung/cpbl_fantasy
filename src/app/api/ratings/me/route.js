import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getMyRating } from '@/lib/server/domains/rating'

// GET：個人積分頁（#484 PR 8）。只回登入者自己的積分、曲線與最近變動，需要登入。
// 回 { success, hasData, me: { rating, games, tier }, start, curve: [{ date, rating, change, games }],
//      recent: [{ date, change, pull, games: [{ leagueName, opponent, weekNumber, result, playoff, delta }] }] }。
// 不含 manager_id、email 與帳號名稱；對手只有聯盟內暱稱。不快取：內容因人而異，網址不含身分。
export const GET = withApi(async (_request, _context, { userId }) => {
  const body = await getMyRating(userId)
  return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
}, { access: 'session', label: 'ratings/me GET', fallback: '伺服器發生錯誤' })
