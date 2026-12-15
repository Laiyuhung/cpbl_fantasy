import { withApi } from '@/lib/server/handler'
import { getMyMatchup } from '@/lib/server/domains/matchup'

// /roster 頁首「本週對戰」用：登入者在「某一天所屬那一週」的對戰（只有自己這一場，比整頁對戰資料輕很多）。
//   GET /api/league/<id>/matchups/mine?date=YYYY-MM-DD   （date 預設台灣時間今天）
//   回傳 { week, matchup, settings }；沒有這一週、或這一週自己沒有對戰 → matchup 為 null，前端顯示「無比賽」
export const GET = withApi(async (request, { params }, { userId }) => {
  const { leagueId } = await params
  return getMyMatchup(leagueId, userId, new URL(request.url).searchParams.get('date'))
}, { access: 'leagueMember', label: 'matchups/mine' })
