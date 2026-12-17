// 名單、加人、丟人、關注球員的前端 API 入口（打哪支、帶什麼）。傳輸與錯誤處理在 apiFetch。
// 失敗時一律丟 ApiClientError（有 status 與中文 message）；409 表示「被別人搶先／狀態已變」，呼叫端通常要重新整理。
import { apiFetch } from '@/lib/client/apiFetch'

/** 某天的名單 → { roster, date } */
export function getRoster(leagueId, managerId, gameDate) {
  return apiFetch(`/api/league/${leagueId}/roster`, { query: { manager_id: managerId, game_date: gameDate }, fallbackError: '讀取名單失敗' })
}

/** 同時讀幾位經理的名單（交易視窗用）→ 每位的 roster 陣列；某位讀不到時那一位是 null，不影響其他人 */
export function getRosters(leagueId, managerIds, gameDate) {
  return Promise.all(managerIds.map((id) => getRoster(leagueId, id, gameDate).then(
    (data) => data.roster || [],
    (err) => { console.error('Failed to fetch roster:', err); return null },
  )))
}

/** 移動球員（換位置、與另一位交換）→ { updates } */
export function moveRosterPlayer(leagueId, { managerId, playerId, currentPosition, targetPosition, swapWithPlayerId, gameDate }) {
  return apiFetch(`/api/league/${leagueId}/roster/move`, {
    body: { managerId, playerId, currentPosition, targetPosition, swapWithPlayerId: swapWithPlayerId || null, gameDate },
    fallbackError: '更新陣容失敗',
  })
}

/** 直接加入自由球員（FA） */
export function addPlayer(leagueId, { playerId, managerId, position, requestId }) {
  return apiFetch(`/api/league/${leagueId}/ownership`, { body: { player_id: playerId, manager_id: managerId, position, request_id: requestId }, fallbackError: '加入失敗' })
}

/** 丟掉（Drop）自己的球員 */
export function dropPlayer(leagueId, { playerId, managerId, requestId }) {
  return apiFetch(`/api/league/${leagueId}/ownership`, { method: 'DELETE', body: { player_id: playerId, manager_id: managerId, request_id: requestId }, fallbackError: 'Drop 失敗' })
}

/** 加入並同時放棄（一次完成）→ { slot } */
export function addDropPlayers(leagueId, { managerId, addPlayerId, dropPlayerId, targetSlot, requestId }) {
  return apiFetch(`/api/league/${leagueId}/transaction/add-drop`, { body: { managerId, addPlayerId, dropPlayerId, targetSlot, requestId }, fallbackError: 'Add-Drop 失敗' })
}

/** 送出 Waiver 申請（dropPlayerId 選填：申請成功時要放棄誰） */
export function claimWaiver({ leagueId, managerId, playerId, dropPlayerId, offWaiver }) {
  return apiFetch('/api/waiver_claims', {
    body: { league_id: leagueId, manager_id: managerId, player_id: playerId, drop_player_id: dropPlayerId || null, off_waiver: offWaiver },
    fallbackError: 'Waiver 申請失敗',
  })
}

/** 我關注的球員 → { watchedIds } */
export function listWatched(leagueId, managerId) {
  return apiFetch('/api/watched', { query: { league_id: leagueId, manager_id: managerId }, fallbackError: '讀取關注名單失敗' })
}

/** 加入或取消關注 */
export function setWatched(leagueId, managerId, playerId, watched) {
  return apiFetch('/api/watched', { method: watched ? 'POST' : 'DELETE', body: { league_id: leagueId, manager_id: managerId, player_id: playerId }, fallbackError: '更新關注名單失敗' })
}

/** 聯盟所有球員的持有狀態 → { ownerships } */
export function getOwnerships(leagueId, { cache } = {}) {
  return apiFetch(`/api/league/${leagueId}/ownership`, { cache, fallbackError: '讀取持有資料失敗' })
}

/** 某位經理本週的加人次數 → { usage, limit, remaining, week } */
export function getAcquisitions(leagueId, managerId, { cache } = {}) {
  return apiFetch(`/api/league/${leagueId}/acquisitions`, { query: { manager_id: managerId }, cache, fallbackError: '讀取加人次數失敗' })
}

/** 多位經理本週的加人次數（不帶 managerIds 就是全部成員）→ { acquisitionsByManager } */
export function getBulkAcquisitions(leagueId, managerIds) {
  return apiFetch(`/api/league/${leagueId}/acquisitions/bulk`, { body: managerIds ? { manager_ids: managerIds } : {}, fallbackError: '讀取加人次數失敗' })
}

/** 聯盟異動紀錄 → { transactions, waivers } */
export function getTransactions(leagueId) {
  return apiFetch(`/api/league/${leagueId}/transactions`, { fallbackError: '讀取異動紀錄失敗' })
}

/** 本週投球局數與加人次數（source: 'boxscore' 時用 box 數據）→ { ip, ... } */
export function getWeeklyIp(leagueId, { managerId, date, source } = {}) {
  return apiFetch(`/api/league/${leagueId}/weekly-ip`, { query: { manager_id: managerId, date, source }, fallbackError: '讀取本週投球局數失敗' })
}

/** 我的 Waiver 申請（含今天已處理的結果）→ { claims } */
export function listWaiverClaims(leagueId, managerId) {
  return apiFetch('/api/waiver_claims/manage', { query: { league_id: leagueId, manager_id: managerId }, fallbackError: '載入失敗' })
}

/** 取消一筆 Waiver 申請 */
export function cancelWaiverClaim(claimId, managerId) {
  return apiFetch('/api/waiver_claims/manage', { method: 'DELETE', body: { claim_id: claimId, manager_id: managerId }, fallbackError: '取消失敗' })
}

/** 調整 Waiver 申請的順序：order 為 [{ id, priority }] */
export function reorderWaiverClaims(managerId, order) {
  return apiFetch('/api/waiver_claims/manage', { method: 'PUT', body: { manager_id: managerId, claims_order: order }, fallbackError: '調整順序失敗' })
}
