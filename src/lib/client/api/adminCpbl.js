// 後台「CPBL 資料匯入與數據登錄」（adminCpbl 領域）的前端 API：打哪支、帶什麼。傳輸、錯誤處理都在 apiFetch。
// 成功回傳伺服器的 JSON（{ success: true, ... }）；失敗丟 ApiClientError：
//   · 伺服器有回 JSON（{ success: false, error, ... }）→ e.message 是 error（沒有就用 fallbackError），e.data 是整個回應（例如 blocked、warnings、outcome）
//   · 連線失敗、回應不是 JSON → e.data 為 null；頁面可用 serverBody(e) 分辨，維持原本「請稍後再試」的訊息
// 每個函式最後一個參數 opts 會併進 apiFetch 的選項（例如 { fallbackError: '轉隊失敗' }）。
// 這些操作有的會打官網、跑很久（帶入官網數據、手動抓取、對戰結算），所以一律不設逾時（和改用 apiFetch 前相同）。
import { apiFetch, ApiClientError } from '@/lib/client/apiFetch'

const call = (path, opts = {}) => apiFetch(path, { timeoutMs: 0, ...opts })
const SCHEDULE = '/api/admin/cpbl-schedule'

/** 伺服器有回 JSON 的失敗 → 那個回應（{ success: false, error, ... }）；連線失敗、回應不是 JSON → null。 */
export const serverBody = (e) => (e instanceof ApiClientError && e.data) || null

/**
 * 把「伺服器有回 JSON 的失敗」也當成回應：回傳那個 body（success: false），連線失敗、回應不是 JSON 照樣丟出。
 * 給原本就用 if (data.success) … else … 處理成功與失敗的畫面用，畫面邏輯不用改。
 *   const data = await settle(getStartingPitchers(date))
 */
export async function settle(promise) {
  try {
    return await promise
  } catch (e) {
    const body = serverBody(e)
    if (body) return body
    throw e
  }
}

// ── 中職賽程 ──
/** 區間內的賽事 → { data } */
export const listSchedule = ({ from, to }, opts = {}) => call(SCHEDULE, { query: { from, to }, ...opts })
/** 同一場的所有列（原賽事＋補賽）→ { data } */
export const listRelatedGames = (uuid, opts = {}) => call(SCHEDULE, { query: { related: uuid }, ...opts })
/** 最小的還沒用過的場次編號 → { next_no, used } */
export const getNextGameNo = ({ year, major, stage }, opts = {}) => call(SCHEDULE, { query: { next_no: 1, year, major, stage }, ...opts })
/** 還沒有補賽的延賽 → { data } */
export const listOpenPostponed = (year, opts = {}) => call(SCHEDULE, { query: { open_postponed: 1, year }, ...opts })
/** 新增賽事（一次多場）→ { count } */
export const createScheduleGames = (schedules, opts = {}) => call(SCHEDULE, { body: { schedules }, ...opts })
/** 修改一場（可同時改期）：{ uuid, updates, reschedule? } → { data, newGame, warning } */
export const updateScheduleGame = (payload, opts = {}) => call(SCHEDULE, { method: 'PUT', body: payload, ...opts })
/** 刪除一場 */
export const deleteScheduleGame = (uuid, opts = {}) => call(SCHEDULE, { method: 'DELETE', query: { uuid }, ...opts })
/** 批次修改／刪除：{ action, uuids, updates? } → { count, message? }；被擋時 e.data.blocked 是每場的原因 */
export const bulkSchedule = (body, opts = {}) => call(`${SCHEDULE}/bulk`, { body, ...opts })
/** 只改比分：{ uuid, away_team_score?, home_team_score? } → { data } */
export const updateScheduleScore = (body, opts = {}) => call(`${SCHEDULE}/score`, { method: 'PUT', body, ...opts })

// ── 升降登錄 ──
/** 某天的升降登錄 → { date, count, records } */
export const listRealTransactions = (date, opts = {}) => call('/api/admin/cpbl-transactions', { query: { date }, ...opts })
/** 貼上升降登錄：{ text, date?, batchMode? } → { inserted, skipped, dates, warnings }；沒有有效資料時 e.data.warnings */
export const importRealTransactions = (body, opts = {}) => call('/api/admin/cpbl-transactions', { body, ...opts })
/** 自動抓取的狀態 */
export const getTransAuto = (opts = {}) => call('/api/admin/cpbl-transactions/auto', { cache: 'no-store', ...opts })
/** 自動抓取：{ enabled } 開關，或 { action: 'run', apply } 立刻抓一次（失敗時 e.data 是這一輪的結果） */
export const transAutoAction = (body, opts = {}) => call('/api/admin/cpbl-transactions/auto', { body, ...opts })

// ── 球員管理與轉隊 ──
/** 球員清單：{ search, team, type, identity, available, sortBy } → { players } */
export const listAdminPlayers = (query = {}, opts = {}) => call('/api/admin/players', { query, ...opts })
/** 新增球員 → { player } */
export const createAdminPlayer = (body, opts = {}) => call('/api/admin/players', { body, ...opts })
/** 修改球員 → { player }（改球隊被擋時 e.data.code === 'TEAM_CHANGE_NOT_ALLOWED'） */
export const updateAdminPlayer = (body, opts = {}) => call('/api/admin/players', { method: 'PUT', body, ...opts })
/** 刪除這位球員會牽連哪些資料 → { impact } */
export const previewPlayerDelete = (playerId, opts = {}) => call('/api/admin/players', { method: 'DELETE', query: { player_id: playerId, preview: 1 }, ...opts })
/** 刪除球員（同一個交易連帶刪除）→ { deleted } */
export const deleteAdminPlayer = (playerId, opts = {}) => call('/api/admin/players', { method: 'DELETE', query: { player_id: playerId }, ...opts })
/** 轉隊紀錄 → { today, history, can_cancel, released, release_scheduled, latest_start } */
export const getPlayerTransfers = (playerId, opts = {}) => call('/api/admin/players/transfer', { query: { player_id: playerId }, ...opts })
/** 登錄轉隊／設為自由球員 → { effective_date, immediate } */
export const transferPlayer = (body, opts = {}) => call('/api/admin/players/transfer', { body, ...opts })
/** 更改初始球隊 → { team } */
export const setInitialTeam = (body, opts = {}) => call('/api/admin/players/transfer', { method: 'PUT', body, ...opts })
/** 撤銷最近一次轉隊 → { team } */
export const cancelPlayerTransfer = (playerId, opts = {}) => call('/api/admin/players/transfer', { method: 'DELETE', query: { player_id: playerId }, ...opts })

// ── 先發打序／先發投手 ──
/** 某天（某一場）的先發打序 → { data, games } */
export const getStartingLineup = (date, gameNo, opts = {}) => call('/api/admin/starting-lineup', { query: { date, game_no: gameNo }, ...opts })
/** 儲存一隊的先發打序：{ date, team, game_no?, lineup } → { inserted } */
export const saveStartingLineup = (body, opts = {}) => call('/api/admin/starting-lineup', { body, ...opts })
/** 刪除一隊的先發打序：{ date, team, game_no? } */
export const deleteStartingLineup = (body, opts = {}) => call('/api/admin/starting-lineup', { method: 'DELETE', body, ...opts })
/** 某天的先發投手 → { data } */
export const getStartingPitchers = (date, opts = {}) => call('/api/admin/starting-pitcher', { query: { date }, ...opts })
/** 儲存某天的先發投手：{ date, pitchers } → { inserted } */
export const saveStartingPitchers = (body, opts = {}) => call('/api/admin/starting-pitcher', { body, ...opts })
/** 刪除一隊某天的先發投手：{ date, team } */
export const deleteStartingPitcher = (body, opts = {}) => call('/api/admin/starting-pitcher', { method: 'DELETE', body, ...opts })

// ── 數據登錄 ──
/** 某天各場比賽、各隊的登錄狀態 → { data } */
export const getStatsEntryLog = (date, opts = {}) => call('/api/admin/stats-entry-log', { query: { date }, ...opts })
/** 寫入打擊數據：{ records, table? } → { count } */
export const insertBattingStats = (body, opts = {}) => call('/api/admin/stats-entry/batting', { body, ...opts })
/** 寫入投球數據：{ records, table? } → { count } */
export const insertPitchingStats = (body, opts = {}) => call('/api/admin/stats-entry/pitching', { body, ...opts })
/** 一鍵帶入官網數據：{ game_uuid, refresh? } → { teams, awayScore, homeScore, finished, ... } */
export const importCpblBox = (body, opts = {}) => call('/api/admin/stats-entry/cpbl-import', { body, ...opts })
/** 某場已登錄的數據（依球隊分組）：{ date, away, home, is_major } → { batting_by_team, pitching_by_team } */
export const getGameRegistered = (query, opts = {}) => call('/api/admin/stats-entry/game-registered', { query, ...opts })
/** Scrape.do 本月剩餘額度 → { configured, active, remaining, max } */
export const getScrapeCredits = (opts = {}) => call('/api/admin/stats-entry/scrape-credits', { cache: 'no-store', ...opts })
/** 對戰比分結算＋排名刷新 → { message, standings_refreshed, seconds, updated_at } */
export const refreshMatchupScores = (opts = {}) => call('/api/admin/update-matchup-scores', { method: 'POST', ...opts })

// ── 官網 box 與即時同步 ──
/** 比賽清單：{ season, kind, status, team, from, to } → { total, seasons, counts, games } */
export const listBoxGames = (query = {}, opts = {}) => call('/api/admin/cpbl-box-games', { query, ...opts })
/** 寫入資料庫的狀況 */
export const getIngestSummary = (opts = {}) => call('/api/admin/cpbl-box-games/ingest', { ...opts })
/** 手動抓一場：{ mode: 'next' } 或 { season, kindCode, gameNo, force? } → { outcome, message }（失敗時看 e.data.outcome／e.data.message） */
export const manualIngest = (body, opts = {}) => call('/api/admin/cpbl-box-games/ingest', { body, ...opts })
/** 即時同步狀態 */
export const getLiveSync = (opts = {}) => call('/api/admin/cpbl-live', { cache: 'no-store', ...opts })
/** 即時同步操作：dry／run／clear_block → { result }（run 失敗時 e.data.result 是這一輪的結果） */
export const liveSyncAction = (action, opts = {}) => call('/api/admin/cpbl-live', { body: { action }, ...opts })
/** 更新即時同步設定（部分欄位即可）→ 更新後的狀態 */
export const saveLiveSyncConfig = (patch, opts = {}) => call('/api/admin/cpbl-live', { method: 'PUT', body: patch, ...opts })
