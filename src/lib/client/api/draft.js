// 選秀的前端 API 入口（選秀室、選秀順序與重置、選秀時程；打哪支、帶什麼）。傳輸與錯誤處理在 apiFetch。
// 一次載入多支的函式（loadDraftResources、loadDraftStats）允許其中幾支失敗：失敗的那一份回 null，不影響其他份。
import { apiFetch } from '@/lib/client/apiFetch'

const orNull = (promise) => promise.catch((err) => { console.error(err); return null })

/** 聯盟目前狀態（pre-draft／drafting now／…）→ { status, ... } */
export function getLeagueStatus(leagueId) {
  return apiFetch(`/api/league/${leagueId}`, { fallbackError: '讀取聯盟狀態失敗' })
}

/** 選秀即時狀態（輪詢用）：目前輪到誰、時限、已選的球員。伺服器沒有 success 欄位以外的保證，所以只看 HTTP 狀態 */
export function getDraftState(leagueId) {
  return apiFetch(`/api/league/${leagueId}/draft/state`, { strict: false, fallbackError: '讀取選秀狀態失敗' })
}

/** 選秀結果（全部已選球員與守位） → { picks, positions } */
export function getDraftPicks(leagueId) {
  return apiFetch(`/api/league/${leagueId}/draft-picks`, { fallbackError: '讀取選秀結果失敗' })
}

/** 某位經理在選秀中的名單配置 → { assignments } */
export function getDraftRoster(leagueId, managerId) {
  return apiFetch(`/api/league/${leagueId}/draft/roster`, { query: { manager_id: managerId }, fallbackError: '讀取選秀名單失敗' })
}

/** 送出選秀 */
export function pickPlayer(leagueId, managerId, playerId) {
  return apiFetch(`/api/league/${leagueId}/draft/pick`, { body: { managerId, playerId }, fallbackError: '選秀失敗' })
}

/** 願望清單 → { queue } */
export function getQueue(leagueId, managerId) {
  return apiFetch(`/api/league/${leagueId}/draft/queue`, { query: { managerId }, fallbackError: '讀取願望清單失敗' })
}
export function addToQueue(leagueId, managerId, playerId) {
  return apiFetch(`/api/league/${leagueId}/draft/queue`, { body: { managerId, playerId }, fallbackError: '加入願望清單失敗' })
}
export function removeFromQueue(leagueId, queueId) {
  return apiFetch(`/api/league/${leagueId}/draft/queue`, { method: 'DELETE', body: { queueId }, fallbackError: '移出願望清單失敗' })
}
/** items: [{ queue_id, rank_order }] */
export function reorderQueue(leagueId, items) {
  return apiFetch(`/api/league/${leagueId}/draft/queue`, { method: 'PUT', body: { items }, fallbackError: '調整順序失敗' })
}

/** 進選秀室時一次載入：球員、聯盟設定、聯盟（含成員）。失敗的那份是 null */
export async function loadDraftResources(leagueId) {
  const [players, settings, league] = await Promise.all([
    orNull(apiFetch('/api/playerslist', { query: { available: true }, fallbackError: '讀取球員失敗' })),
    orNull(apiFetch('/api/league-settings', { query: { league_id: leagueId }, fallbackError: '讀取聯盟設定失敗' })),
    orNull(apiFetch(`/api/league/${leagueId}`, { fallbackError: '讀取聯盟失敗' })),
  ])
  return { players, settings, league }
}

/** 某個數據區間的打擊／投球數據與聯盟排名。失敗的那份是 null */
export async function loadDraftStats(leagueId, timeWindow) {
  const query = { time_window: timeWindow }
  const [batting, pitching, rankings] = await Promise.all([
    orNull(apiFetch('/api/playerStats/batting-summary', { query, fallbackError: '讀取打擊數據失敗' })),
    orNull(apiFetch('/api/playerStats/pitching-summary', { query, fallbackError: '讀取投球數據失敗' })),
    orNull(apiFetch(`/api/league/${leagueId}/rankings`, { query, fallbackError: '讀取排名失敗' })),
  ])
  return { batting, pitching, rankings }
}

/** 選秀時間是否被重置、需要重新設定 → { needsReset, resetRecord, ... } */
export function getDraftResetState(leagueId) {
  return apiFetch(`/api/league/${leagueId}/draft-reset`, { fallbackError: '讀取選秀重置狀態失敗' })
}

/** 重新設定被重置的選秀時間（主委／副主委） */
export function resetDraftTime(leagueId, newDraftTime) {
  return apiFetch(`/api/league/${leagueId}/draft-reset`, { body: { newDraftTime }, fallbackError: '更新選秀時間失敗' })
}

/** 產生選秀順序並初始化選秀（主委／副主委） */
export function initDraft(leagueId, managerId) {
  return apiFetch(`/api/league/${leagueId}/draft/init`, { body: { managerId }, fallbackError: '產生選秀順序失敗' })
}

/**
 * 選秀開始前調整順位（主委／副主委，#503）：
 *   managerOrder＝調整後的第 1 輪順序（蛇形、線性：其他輪連動；每輪隨機：其他輪保持原樣）；
 *   reshuffle: true＝重新亂排所有輪（只有「每輪隨機」）。
 */
export function reorderDraft(leagueId, managerId, { managerOrder, reshuffle } = {}) {
  return apiFetch(`/api/league/${leagueId}/draft/order`, { body: { managerId, ...(reshuffle ? { reshuffle: true } : { managerOrder }) }, fallbackError: '調整選秀順位失敗' })
}

/** 全站選秀時程（建立／編輯聯盟時看）：時間線、提議時間的衝突、可用時段 → { timeline, conflicts, invalidSlot, availableSlots, ... } */
export function getDraftTimeline({ proposedTime, excludeLeagueId } = {}) {
  return apiFetch('/api/draft-timeline', { query: { proposedTime, excludeLeagueId }, fallbackError: '無法載入時間線' })
}
