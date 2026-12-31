// 手動登錄選秀（離線登錄，#503／#511）的前端 API 入口。傳輸與錯誤處理在 apiFetch。
// 失敗時丟 ApiClientError：err.status 是 HTTP 狀態，err.data 是伺服器回應（含 code、violations、latest）。
//   409 REVISION_CONFLICT／DRAFT_REPLACED：err.data.latest 是目前的 { draftId, revision, entries? }
//   422 VIOLATIONS：err.data.violations 是全部違規（與 offlineDraftRules.js 的格式相同）
import { apiFetch } from '@/lib/client/apiFetch'

const base = (leagueId) => `/api/league/${leagueId}/offline-draft`

/** 登錄狀態：state 'none'／'draft'／'submitted'、期限、進度；管理員另外有 draftId、revision、entries、teams */
export function getOfflineDraft(leagueId) {
  return apiFetch(base(leagueId), { fallbackError: '讀取登錄狀態失敗' })
}

/** 開始登錄 → { draftId, revision, rounds } */
export function startOfflineDraft(leagueId) {
  return apiFetch(base(leagueId), { body: { action: 'start' }, fallbackError: '開始登錄失敗' })
}

/** 儲存草稿（整份取代）→ { draftId, revision, savedAt } */
export function saveOfflineDraft(leagueId, { draftId, revision, entries }) {
  return apiFetch(base(leagueId), { method: 'PUT', body: { draftId, revision, entries }, fallbackError: '儲存草稿失敗' })
}

/** 送出 → { picks } */
export function submitOfflineDraft(leagueId, { draftId, revision }) {
  return apiFetch(`${base(leagueId)}/submit`, { body: { draftId, revision }, fallbackError: '送出失敗' })
}

/** 放棄草稿 */
export function discardOfflineDraft(leagueId, { draftId, revision }) {
  return apiFetch(`${base(leagueId)}/discard`, { body: { draftId, revision }, fallbackError: '放棄草稿失敗' })
}

/** 可選的球員（與選秀室同一個來源）→ { players } */
export function getAvailablePlayers() {
  return apiFetch('/api/playerslist', { query: { available: true }, fallbackError: '讀取球員失敗' })
}
