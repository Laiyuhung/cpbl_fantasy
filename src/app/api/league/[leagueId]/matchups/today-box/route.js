import { withApi } from '@/lib/server/handler'
import { getTodayBox } from '@/lib/server/domains/matchup'

// 對戰頁「官網數據」模式要的「今天」原料（roster／box／recorded 三份小資料，由前端和已載入的本週數據合併）
//   GET /api/league/<id>/matchups/today-box            （預設台灣時間今天）
//   GET /api/league/<id>/matchups/today-box?date=YYYY-MM-DD
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  return getTodayBox(leagueId, new URL(request.url).searchParams.get('date'))
}, { access: 'leagueMember', label: 'matchups/today-box' })
