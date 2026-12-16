import { apiFetch } from '@/lib/client/apiFetch'
// 移轉隊伍（#175）的前端入口：聯盟管理員送出／取消接手請求，被請求的人接受／婉拒。
// 失敗一律丟 ApiClientError（message 是中文，可直接顯示；status 是 HTTP 狀態碼）。

const adminPath = (leagueId) => `/api/admin/leagues/${encodeURIComponent(leagueId)}/transfer-manager`
const requestPath = (requestId) => `/api/transfer-requests/${encodeURIComponent(requestId)}`

/** 這個聯盟還在等對方回覆的接手請求 → { requests, can_direct } */
export const listTransferRequests = (leagueId) => apiFetch(adminPath(leagueId), { fallbackError: '讀取移轉請求失敗' })

/** 預覽：原成員與新玩家（信箱或使用者 ID）的名稱 */
export const previewTransfer = (leagueId, oldManagerId, newIdentifier) =>
  apiFetch(adminPath(leagueId), { query: { old_manager_id: oldManagerId, new_identifier: newIdentifier }, fallbackError: '驗證移轉請求失敗' })

/** 送出接手請求；mode 'direct' 只有網站管理員能用（直接移轉） */
export const submitTransfer = (leagueId, { oldManagerId, newManagerId, mode = 'request' }) =>
  apiFetch(adminPath(leagueId), { body: { old_manager_id: oldManagerId, new_manager_id: newManagerId, mode }, timeoutMs: 30000, fallbackError: '移轉失敗' })

export const cancelTransferRequest = (leagueId, requestId) =>
  apiFetch(adminPath(leagueId), { body: { action: 'cancel', request_id: requestId }, fallbackError: '取消失敗' })

/** 被請求的人：讀取請求 */
export const getTransferRequest = (requestId) => apiFetch(requestPath(requestId), { fallbackError: '讀取移轉請求失敗' })

/** 被請求的人：accept 或 decline */
export const respondTransferRequest = (requestId, action) =>
  apiFetch(requestPath(requestId), { body: { action }, timeoutMs: 30000, fallbackError: '處理失敗，請稍後再試' })
