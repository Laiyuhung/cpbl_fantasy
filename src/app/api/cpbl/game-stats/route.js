import { withApi } from '@/lib/server/handler'
import { getGameStats } from '@/lib/server/domains/adminCpbl'

// 一場比賽已登錄的打者／投手成績（batting_stats／pitching_stats，用賽程的 game_uuid 對應）。
//   GET /api/cpbl/game-stats?uuid=<cpbl_schedule.uuid>（&league_id=：在測試聯盟裡看模擬賽程時帶）
//   · 給「官網逐局數據」（cpbl_game_boxscores）沒有的比賽用：模擬賽程、手動登錄的場次、舊球季
//   · 只讀資料庫；模擬賽程的數據只有測試聯盟（帶 league_id）與網站管理員看得到
export const GET = withApi(async (request) => {
  const q = new URL(request.url).searchParams
  return getGameStats(q.get('uuid'), q.get('league_id'))
}, { access: 'session', label: 'cpbl-game-stats', fallback: '讀取數據失敗' })
