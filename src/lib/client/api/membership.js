// 成員、邀請、加入申請、續開、建立聯盟額度、玩家參與的聯盟、接手隊伍請求：前端 API 入口（打哪支、帶什麼）。
// 傳輸與錯誤處理在 apiFetch；失敗一律丟 ApiClientError（中文 message，伺服器的回應內容在 error.data）。
import { apiFetch } from '@/lib/client/apiFetch'

// ── 我參加的聯盟（側欄、首頁）──
const inFlightLeaguesRequests = new Map()

/** 我參加的聯盟（含戰績與本週對戰）→ leagues 陣列。同一位使用者同時只發一次請求；伺服器回錯誤（例如未登入）當作沒有聯盟 */
export async function fetchManagerLeagues(userId) {
  if (!userId) return []

  if (inFlightLeaguesRequests.has(userId)) {
    return inFlightLeaguesRequests.get(userId)
  }

  const request = apiFetch('/api/managers/leagues', { body: { user_id: userId }, strict: false })
    .then((data) => data?.leagues || [])
    .catch((err) => {
      if (err?.status) return [] // 伺服器回了錯誤（例如未登入）：和以前一樣當作沒有聯盟
      throw err
    })
    .finally(() => {
      inFlightLeaguesRequests.delete(userId)
    })

  inFlightLeaguesRequests.set(userId, request)
  return request
}

/** 某位玩家參與的聯盟與成績（點玩家名字時看）。leagueId：目前所在聯盟（只有它顯示名稱）；reveal：後台看全部 */
export function getManagerLeagueHistory(managerId, { leagueId, reveal } = {}) {
  const query = reveal ? { reveal: 1 } : { league_id: leagueId }
  return apiFetch(`/api/managers/${managerId}/leagues`, { query, cache: 'no-store', fallbackError: '讀取失敗' })
}

// ── 建立聯盟額度、續開 ──
/** 建立聯盟額度 → { quota } */
export function getCreateLeagueQuota(userId) {
  return apiFetch('/api/create_league_quota', { query: { user_id: userId }, fallbackError: '讀取額度失敗' })
}

/** 能不能續開下一季 → { can_renew, reason, renewed_to }；full：另外帶上續開表單要預填的 settings、categoryWeights、members（不能續開時丟錯，error.data 有 reason） */
export function getRenewInfo(leagueId, { full = false } = {}) {
  return apiFetch(`/api/league/${encodeURIComponent(leagueId)}/renew-info`, { query: { full: full ? 1 : undefined }, fallbackError: '無法續開這個聯盟' })
}

// ── 邀請 ──
/** 聯盟的邀請連結 → { path } */
export function getInviteLink(leagueId) {
  return apiFetch(`/api/league/${leagueId}/invite`, { fallbackError: '取得邀請連結失敗' })
}

/** 邀請管理：待回覆的邀請、可邀請的上一季成員 → { pending, candidates, max_teams, member_count, unavailable } */
export function listInvites(leagueId) {
  return apiFetch(`/api/league/${leagueId}/invites`, { fallbackError: '讀取邀請失敗' })
}

/** 邀請管理的動作：body.action 為 invite／invite_by／remind／cancel（照伺服器定義） */
export function manageInvites(leagueId, body) {
  return apiFetch(`/api/league/${leagueId}/invites`, { body, fallbackError: '處理失敗' })
}

/** 專屬邀請頁：我收到的這個邀請 → { invite, league, inviter_name, already_member, blocked_reason } */
export function getMyInvite(inviteId) {
  return apiFetch(`/api/invites/${inviteId}`, { cache: 'no-store', fallbackError: '無法讀取這個邀請' })
}

/** 接受或婉拒邀請：action 為 accept／decline → 接受時有 { league_id } */
export function respondToInvite(inviteId, action) {
  return apiFetch(`/api/invites/${inviteId}`, { body: { action }, fallbackError: '處理失敗' })
}

// ── 加入 ──
/** 我和這個聯盟的關係（是否被邀請、預留名額、是否需要審核）→ { invited, invite_id, reserved_others, needs_approval } */
export function getJoinStatus(leagueId, { managerId, code } = {}) {
  return apiFetch(`/api/league/${leagueId}/join`, { query: { manager_id: managerId, code }, fallbackError: '讀取加入狀態失敗' })
}

/** 加入聯盟或婉拒邀請：body { manager_id, code, expect_approval } 或 { manager_id, action: 'decline' } → 需要審核時 { pending, message } */
export function joinLeague(leagueId, body) {
  return apiFetch(`/api/league/${leagueId}/join`, { body, fallbackError: '加入聯盟失敗' })
}

/** 待審核的加入申請 → { requests, requires_approval } */
export function listJoinRequests(leagueId) {
  return apiFetch(`/api/league/${leagueId}/join-requests`, { fallbackError: '讀取加入申請失敗' })
}

/** 核准或拒絕加入申請：action 為 approve／reject */
export function decideJoinRequest(leagueId, requestId, action) {
  return apiFetch(`/api/league/${leagueId}/join-requests`, { body: { request_id: requestId, action }, fallbackError: '處理失敗' })
}

// ── 成員 ──
/** 修改自己的暱稱 */
export function updateNickname(leagueId, managerId, nickname) {
  return apiFetch(`/api/league/${leagueId}/member`, { method: 'PATCH', body: { manager_id: managerId, nickname }, fallbackError: '發生錯誤，請再試一次。' })
}

/** 移出成員或自己退出聯盟 */
export function removeMember(leagueId, managerId) {
  return apiFetch(`/api/league/${leagueId}/member`, { method: 'DELETE', body: { manager_id: managerId }, fallbackError: '發生錯誤，請再試一次。' })
}

/** 變更成員角色（主委） */
export function changeMemberRole(leagueId, managerId, role) {
  return apiFetch(`/api/league/${leagueId}/member/role`, { method: 'PATCH', body: { manager_id: managerId, role }, fallbackError: '發生錯誤，請再試一次。' })
}

// ── 接手隊伍請求（#175）：被請求的人在 /transfer/<請求編號> 頁看、接受或婉拒 ──
const transferRequestPath = (requestId) => `/api/transfer-requests/${encodeURIComponent(requestId)}`

/** 被請求的人：讀取請求 */
export const getTransferRequest = (requestId) => apiFetch(transferRequestPath(requestId), { fallbackError: '讀取移轉請求失敗' })

/** 被請求的人：accept 或 decline */
export const respondTransferRequest = (requestId, action) =>
  apiFetch(transferRequestPath(requestId), { body: { action }, timeoutMs: 30000, fallbackError: '處理失敗，請稍後再試' })
