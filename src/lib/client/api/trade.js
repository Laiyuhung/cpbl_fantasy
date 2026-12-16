// 交易相關 API 的前端入口（打哪支、帶什麼）。傳輸、逾時、錯誤處理都在 apiFetch。
// 失敗時一律丟 ApiClientError，message 是可直接顯示的中文。
import { apiFetch } from '@/lib/client/apiFetch'

/** 我參與的交易（用來標記「交易中」的球員）→ { trades } */
export function listTrades(leagueId, managerId) {
  return apiFetch('/api/trade/list', { query: { league_id: leagueId, manager_id: managerId }, fallbackError: '讀取交易失敗' })
}

/** 我待處理的交易數量 → { count } */
export function countTrades(leagueId, managerId) {
  return apiFetch('/api/trade/count', { query: { league_id: leagueId, manager_id: managerId }, fallbackError: '讀取交易數量失敗' })
}

/** 交易視窗用的完整清單（含聯盟設定、我的角色、否決門檻）→ { trades, settings, viewer_role, ... } */
export function listPendingTrades(leagueId, managerId, timeWindow) {
  return apiFetch('/api/trade/pending', { query: { league_id: leagueId, manager_id: managerId, time_window: timeWindow }, fallbackError: '讀取交易失敗' })
}

/** 送出交易提案 */
export function proposeTrade({ leagueId, initiatorId, recipientId, initiatorPlayerIds, recipientPlayerIds }) {
  return apiFetch('/api/trade/pending', {
    body: {
      league_id: leagueId,
      initiator_manager_id: initiatorId,
      recipient_manager_id: recipientId,
      initiator_player_ids: initiatorPlayerIds,
      recipient_player_ids: recipientPlayerIds,
    },
    fallbackError: '無法送出交易提案，請稍後再試',
  })
}

/** 回應交易：action 為 accept／reject／cancel 等（照伺服器定義） */
export function respondTrade(tradeId, action, managerId) {
  return apiFetch('/api/trade/respond', { body: { trade_id: tradeId, action, manager_id: managerId }, fallbackError: '操作失敗' })
}

/** 否決一筆已接受的交易 */
export function vetoTrade(tradeId, managerId) {
  return apiFetch('/api/trade/veto', { body: { trade_id: tradeId, manager_id: managerId }, fallbackError: '否決失敗' })
}
