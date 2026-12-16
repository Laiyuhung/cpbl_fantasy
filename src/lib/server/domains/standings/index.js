import 'server-only'
// 排名與季後賽領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getStandings, getLiveStandings, getFinalStandings, replaceFinalStandings, getPlayoffMatchups, getPlayoffPlan,
  getPlayerRankings, getManagerRankings, getRecordBook, setTeamsFinalized,
} from './service'
