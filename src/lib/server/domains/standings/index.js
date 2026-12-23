import 'server-only'
// 排名與季後賽領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getStandings, getLiveStandings, getFinalStandings, replaceFinalStandings, getPlayoffMatchups, getPlayoffPlan,
  getPlayerRankings, getManagerRankings, getRecordBook, setTeamsFinalized,
  // 其他領域也會用到：淘汰鎖定（roster／trade）、確定晉級（leagueRead）
  checkEliminatedStatus, getClinchedManagerIds,
} from './service'
// 戰績同分／季後賽平手的說明（聯盟首頁 bootstrap 用）
export { addStandingsTieNotes, addPlayoffTieReasons } from './tieNotes'
// 球員在聯盟內各時間區間的名次（player 領域的球員詳細視窗用）
export { getPlayerRanks } from './playerRanks'
// 歷史賽季（/api/history/*）
export {
  getHistoryOverview, getHistoryAvailability, getHistoryLeagueSummary, getHistoryMatchups,
  getHistorySeries, getHistoryTransactions, getHistoryDraft,
} from './history'
