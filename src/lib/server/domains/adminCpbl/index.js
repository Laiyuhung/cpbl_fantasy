import 'server-only'
// CPBL 資料匯入與數據登錄（adminCpbl）的對外入口：route 與排程只能 import 這個檔（規範見 docs/architecture/domains.md）。
// 抓官網與排程引擎（cpblIngest、cpblLive、cpblLiveSync、cpblTransSync、lineupSync、scrapeDoUsage…）在這個資料夾裡；
// node 腳本與測試可以直接 import 那些檔（它們不用 '@/' 別名、接受注入的資料庫 client）。
export {
  // 官網 box（後台）
  listBoxGames, getIngestSummary, manualIngestGame,
  // 即時同步（後台）
  getLiveSyncStatus, saveLiveSyncConfig, liveSyncAction,
  // 玩家端讀官網數據
  getStoredLiveBox, getGameStats, getBoxCadence,
  // 排程
  cronLiveTick, cronTransTick, cronIngestToday, cronIngestBackfill,
} from './service.js'

// 過渡：還沒遷移的 route（數據登錄的 cpbl-import、升降登錄的 cpbl-transactions／auto）暫時直接用引擎的函式，
// 遷移那幾支 route 時改成上面的 service 函式並移除這幾行。
export { usingScrapeDo } from './cpblLive.js'
export { buildTeamText } from './cpblBoxText.js'
export { normalizeTeam, mapAction, parseDate, buildTransStatus, setTransAutoEnabled, runTransTick } from './cpblTransSync.js'
