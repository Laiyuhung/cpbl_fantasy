// 名單、加人、丟人、關注球員的前端 API 入口（打哪支、帶什麼）。傳輸與錯誤處理在 apiFetch。
// 失敗時一律丟 ApiClientError（有 status 與中文 message）；409 表示「被別人搶先／狀態已變」，呼叫端通常要重新整理。
import { apiFetch } from '@/lib/client/apiFetch'

/** 某天的名單 → { roster, date } */
export function getRoster(leagueId, managerId, gameDate) {
  return apiFetch(`/api/league/${leagueId}/roster`, { query: { manager_id: managerId, game_date: gameDate }, fallbackError: '讀取名單失敗' })
}

/** 移動球員（換位置、與另一位交換）→ { updates } */
export function moveRosterPlayer(leagueId, { managerId, playerId, currentPosition, targetPosition, swapWithPlayerId, gameDate }) {
  return apiFetch(`/api/league/${leagueId}/roster/move`, {
    body: { managerId, playerId, currentPosition, targetPosition, swapWithPlayerId: swapWithPlayerId || null, gameDate },
    fallbackError: '更新陣容失敗',
  })
}

/** 直接加入自由球員（FA） */
export function addPlayer(leagueId, { playerId, managerId, position }) {
  return apiFetch(`/api/league/${leagueId}/ownership`, { body: { player_id: playerId, manager_id: managerId, position }, fallbackError: '加入失敗' })
}

/** 丟掉（Drop）自己的球員 */
export function dropPlayer(leagueId, { playerId, managerId }) {
  return apiFetch(`/api/league/${leagueId}/ownership`, { method: 'DELETE', body: { player_id: playerId, manager_id: managerId }, fallbackError: 'Drop 失敗' })
}

/** 加入並同時放棄（一次完成）→ { slot } */
export function addDropPlayers(leagueId, { managerId, addPlayerId, dropPlayerId, targetSlot }) {
  return apiFetch(`/api/league/${leagueId}/transaction/add-drop`, { body: { managerId, addPlayerId, dropPlayerId, targetSlot }, fallbackError: 'Add-Drop 失敗' })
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
