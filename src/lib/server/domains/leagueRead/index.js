import 'server-only'
// 聯盟讀取聚合領域的對外入口：route 與其他領域只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getHomeBootstrap, getNavbarBootstrap, getSettingsBootstrap, getPlayersBootstrap, getOverviewBootstrap,
  getLeagueOverview, getLeagueStatusOnly, deleteLeague, listPublicLeagues, markOnboardingSeen,
} from './service'
export { getRosterBootstrap } from './rosterBootstrap'
