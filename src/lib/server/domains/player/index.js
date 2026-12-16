import 'server-only'
// 球員資料領域的對外入口：route 與其他領域只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getEnglishLastNames, addPlayer, summarizeStats,
  getPlayersList, getStartingStatus, getStatsSummary, getSummaryStats,
  getPlayerStats, getRecentGames, getGameDayStatus, getPlayerBasic, getPlayerDetail,
} from './service'
export { getDailyBatting, getDailyPitching } from './dailyStats'
