import 'server-only'
// 網站管理（系統設定）領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getSwitch, setSwitch, listSeasonStartPlayers, addSeasonStartPlayer, removeSeasonStartPlayer,
  getCronHealth, getCronRuns, delayLegacySchedule, getScheduleWeeks, replaceScheduleWeeks, delayScheduleWeeks,
} from './service.js'
