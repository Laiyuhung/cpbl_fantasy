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
  // 中職賽程（後台）
  querySchedule, createScheduleGames, updateScheduleGame, deleteScheduleGame, bulkSchedule, updateScheduleScore,
  // 升降登錄（後台）
  listRealTransactions, importRealTransactions, getTransAutoStatus, transAutoAction,
  // 球員管理與轉隊（後台）
  listAdminPlayers, createAdminPlayer, updateAdminPlayer, previewPlayerDelete, deleteAdminPlayer,
  getPlayerTransfers, transferPlayer, setInitialTeam, cancelPlayerTransfer,
  // 先發打序／先發投手（後台）
  getStartingLineup, saveStartingLineup, deleteStartingLineup, getStartingPitchers, saveStartingPitchers, deleteStartingPitcher,
  // 數據登錄（後台）
  getStatsEntryLog, insertBattingStats, insertPitchingStats, importCpblBox, getGameRegistered, getScrapeCredits, refreshMatchupScores,
  // 排程
  cronLiveTick, cronTransTick, cronIngestToday, cronIngestBackfill,
} from './service.js'
