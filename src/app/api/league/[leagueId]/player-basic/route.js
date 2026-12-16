import { withApi } from '@/lib/server/handler'
import { getPlayerBasic } from '@/lib/server/domains/player'

// 單一球員加入／Waiver／Drop 前檢查要用的基本資料：身分（洋將）、真實狀態（一軍／二軍…）、守位、球隊，
// 以及球員視窗標頭要顯示的「今日賽事」（game_info）和持有率（roster_percentage）。
// 聯盟首頁等地方手上的球員物件不一定有這些欄位，所以加入前向這裡補齊。必須是聯盟成員。
export const GET = withApi(async (request, { params }) => {
  const playerId = new URL(request.url).searchParams.get('player_id')
  return getPlayerBasic((await params).leagueId, playerId)
}, { access: 'leagueMember', label: 'player-basic', fallback: '系統錯誤' })
