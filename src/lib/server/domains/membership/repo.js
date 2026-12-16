import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getManagerLeagues } from '@/lib/server/getManagerLeagues'
import { leagueRepo } from '@/lib/server/repos/leagueRepo'

// 成員、邀請、加入申請的資料表操作。回傳 { data, error }（有些是 count），由 service 決定怎麼處理錯誤。
const now = () => new Date().toISOString()

// ── 聯盟設定／成員 ──
export const findInvitePermissions = (leagueId) => supabase.from('league_settings').select('invite_permissions').eq('league_id', leagueId).maybeSingle()
export const findJoinApprovalSetting = (leagueId) => supabase.from('league_settings').select('public_join_requires_approval').eq('league_id', leagueId).maybeSingle()
export const findInviteSettings = (leagueId) => supabase.from('league_settings').select('max_teams, renewed_from').eq('league_id', leagueId).maybeSingle()
export const findRenewedFrom = (leagueId) => supabase.from('league_settings').select('renewed_from').eq('league_id', leagueId).maybeSingle()
export const findLeagueName = (leagueId) => supabase.from('league_settings').select('league_name').eq('league_id', leagueId).maybeSingle()
export const findLeagueSummary = (leagueId) => supabase.from('league_settings').select('league_id, league_name, max_teams, scoring_type, draft_type, live_draft_time, start_scoring_on, playoffs').eq('league_id', leagueId).maybeSingle()
export const listMemberIds = (leagueId) => supabase.from('league_members').select('manager_id').eq('league_id', leagueId)
export const listMembersWithNickname = (leagueId) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId)
export const findMember = (leagueId, managerId, columns) => supabase.from('league_members').select(columns).eq('league_id', leagueId).eq('manager_id', managerId).single()
export const updateMemberNickname = (leagueId, managerId, nickname) => supabase.from('league_members').update({ nickname }).eq('league_id', leagueId).eq('manager_id', managerId)
export const updateMemberRole = (leagueId, managerId, role) => supabase.from('league_members').update({ role }).eq('league_id', leagueId).eq('manager_id', managerId)
export const findFinalized = (leagueId) => supabase.from('league_finalized_status').select('league_id').eq('league_id', leagueId).single()
export const removeMemberRpc = (leagueId, managerId) => supabase.rpc('remove_league_member', { p_league_id: leagueId, p_manager_id: managerId })
// 換經理人：所有寫入在資料庫函式的同一個交易內（#115）
export const transferLeagueManagerRpc = (leagueId, oldManagerId, newManagerId) => supabase.rpc('transfer_league_manager', { p_league_id: leagueId, p_old_manager_id: oldManagerId, p_new_manager_id: newManagerId })

// ── 管理員 ──
export const findManagerName = (managerId) => supabase.from('managers').select('name').eq('manager_id', managerId).maybeSingle()
export const listManagerNames = (ids) => supabase.from('managers').select('manager_id, name').in('manager_id', ids)
export const findManagerById = (id) => supabase.from('managers').select('manager_id, name').eq('manager_id', id).maybeSingle()
export const findManagersByEmail = (escaped) => supabase.from('managers').select('manager_id, name').ilike('email_address', escaped).limit(2)

// ── 邀請（league_invites）──
export const probeInvites = () => supabase.from('league_invites').select('id').limit(1)
export const findMyPendingInviteId = (leagueId, managerId) => supabase.from('league_invites').select('id').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle()
export const findMyPendingInvite = (leagueId, managerId) => supabase.from('league_invites').select('id, created_at').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle()
export const declinePendingInvite = (leagueId, managerId) => supabase.from('league_invites').update({ status: 'declined', decided_at: now() }).eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').select('id')
export const acceptPendingInvites = (leagueId, managerId) => supabase.from('league_invites').update({ status: 'accepted', decided_at: now() }).eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending')
export const findInviteById = (id) => supabase.from('league_invites').select('id, league_id, manager_id, invited_by, status, created_at, decided_at').eq('id', id).maybeSingle()
export const declineInviteById = (id) => supabase.from('league_invites').update({ status: 'declined', decided_at: now() }).eq('id', id).eq('status', 'pending').select('id')
export const acceptInviteById = (id) => supabase.from('league_invites').update({ status: 'accepted', decided_at: now() }).eq('id', id).eq('status', 'pending')
export const listPendingInvites = (leagueId) => supabase.from('league_invites').select('id, manager_id').eq('league_id', leagueId).eq('status', 'pending')
export const acceptInvites = (ids) => supabase.from('league_invites').update({ status: 'accepted', decided_at: now() }).in('id', ids).eq('status', 'pending')
export const listPendingInvitesFull = (leagueId) => supabase.from('league_invites').select('id, manager_id, invited_by, created_at').eq('league_id', leagueId).eq('status', 'pending').order('created_at', { ascending: true })
export const findPendingInviteOf = (leagueId, inviteId) => supabase.from('league_invites').select('manager_id').eq('id', inviteId).eq('league_id', leagueId).eq('status', 'pending').maybeSingle()
export const cancelInvite = (leagueId, inviteId) => supabase.from('league_invites').update({ status: 'cancelled', decided_at: now() }).eq('id', inviteId).eq('league_id', leagueId).eq('status', 'pending').select('id')
export const findPendingInviteForRemind = (leagueId, inviteId) => supabase.from('league_invites').select('id, manager_id, created_at').eq('id', inviteId).eq('league_id', leagueId).eq('status', 'pending').maybeSingle()
export const findPendingInviteByTarget = (leagueId, managerId) => supabase.from('league_invites').select('id').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle()
export const countInvitesSince = (leagueId, since) => supabase.from('league_invites').select('id', { count: 'exact', head: true }).eq('league_id', leagueId).gte('created_at', since)
export const insertInvites = (rows) => supabase.from('league_invites').insert(rows)
export const listPendingInvitesAmong = (leagueId, managerIds) => supabase.from('league_invites').select('manager_id').eq('league_id', leagueId).eq('status', 'pending').in('manager_id', managerIds)

// ── 邀請提醒通知 ──
export const listRemindNotifications = () => supabase.from('notifications').select('dedupe_key, created_at').like('dedupe_key', 'invite-remind:%').order('created_at', { ascending: false }).limit(2000)
// 取消邀請時收回提醒（只刪還沒讀的）
export const deleteUnreadRemindNotifications = (managerId, inviteId) => supabase.from('notifications').delete().eq('manager_id', managerId).like('dedupe_key', `invite-remind:${inviteId}:%`).is('read_at', null)
export const findNotificationByDedupe = (managerId, dedupe) => supabase.from('notifications').select('id').eq('manager_id', managerId).eq('dedupe_key', dedupe).maybeSingle()

// ── 加入申請（league_join_requests）──
export const findMyPendingJoinRequest = (leagueId, managerId) => supabase.from('league_join_requests').select('id').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle()
export const findMyPendingJoinRequestFull = (leagueId, managerId) => supabase.from('league_join_requests').select('id, created_at').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle()
export const insertJoinRequest = (leagueId, managerId) => supabase.from('league_join_requests').insert({ league_id: leagueId, manager_id: managerId })
export const listPendingJoinRequests = (leagueId) => supabase.from('league_join_requests').select('id, manager_id, created_at').eq('league_id', leagueId).eq('status', 'pending').order('created_at', { ascending: true })
export const findJoinRequest = (leagueId, requestId) => supabase.from('league_join_requests').select('id, manager_id, status').eq('id', requestId).eq('league_id', leagueId).maybeSingle()
export const claimJoinRequest = (requestId, status, decidedBy) => supabase.from('league_join_requests').update({ status, decided_at: now(), decided_by: decidedBy }).eq('id', requestId).eq('status', 'pending').select('id')
export const restoreJoinRequest = (requestId) => supabase.from('league_join_requests').update({ status: 'pending', decided_at: null, decided_by: null }).eq('id', requestId)

// ── 玩家參與的聯盟（點玩家名字時看的聯盟紀錄、首頁「我的聯盟」）──
export const findManagerBasic = (managerId) => supabase.from('managers').select('manager_id, name').eq('manager_id', managerId).maybeSingle()
export const listMembershipsOf = (managerId) => supabase.from('league_members').select('league_id, nickname, role, joined_at').eq('manager_id', managerId)
export const listMyLeagueIds = (managerId) => supabase.from('league_members').select('league_id').eq('manager_id', managerId)
export const listMyAdminLeagueIds = (managerId) => supabase.from('league_members').select('league_id').eq('manager_id', managerId).in('role', ['Commissioner', 'Co-Commissioner'])
export const findPendingInviteIn = (managerId, leagueIds) => supabase.from('league_invites').select('id').eq('manager_id', managerId).eq('status', 'pending').in('league_id', leagueIds).limit(1)
export const findPendingJoinRequestIn = (managerId, leagueIds) => supabase.from('league_join_requests').select('id').eq('manager_id', managerId).eq('status', 'pending').in('league_id', leagueIds).limit(1)
export const listLeagueSettingsBrief = (ids) => supabase.from('league_settings').select('league_id, league_name, scoring_type, max_teams').in('league_id', ids)
export const listLeagueStatuses = (ids) => supabase.from('league_statuses').select('league_id, status').in('league_id', ids)
export const listStandingsOf = (managerId, ids) => supabase.from('v_league_standings').select('league_id, wins, losses, ties, rank').eq('manager_id', managerId).in('league_id', ids)
export const listFinalStandingsOf = (managerId, ids) => supabase.from('league_final_standings').select('league_id, rank').eq('manager_id', managerId).in('league_id', ids)
export const listScheduleStarts = (ids) => supabase.from('league_schedule').select('league_id, week_start').in('league_id', ids).order('week_start', { ascending: true }).limit(5000)
// 首頁「我的聯盟」：聯盟、戰績、本週對戰一起算好（lib/server/getManagerLeagues.js）
export const loadManagerLeagues = (managerId) => getManagerLeagues(supabase, managerId)
// ── 接手隊伍請求（league_transfer_requests，#175）──
const TRANSFER_REQUEST_COLUMNS = 'id, league_id, old_manager_id, new_manager_id, requested_by, status, failure_reason, created_at, expires_at, responded_at'
export const findTransferRequest = (id) => supabase.from('league_transfer_requests').select(TRANSFER_REQUEST_COLUMNS).eq('id', id).maybeSingle()
export const listPendingTransferRequests = (leagueId) => supabase.from('league_transfer_requests').select(TRANSFER_REQUEST_COLUMNS).eq('league_id', leagueId).eq('status', 'pending').order('created_at', { ascending: true })
export const insertTransferRequest = (row) => supabase.from('league_transfer_requests').insert(row)
// 只改還在等待中的那幾筆；回傳被改到的 id
export const closePendingTransferRequestsOfTeam = (leagueId, oldManagerId, status) => supabase.from('league_transfer_requests').update({ status, responded_at: now() }).eq('league_id', leagueId).eq('old_manager_id', oldManagerId).eq('status', 'pending').select('id')
export const closeTransferRequest = (id, status, extra = {}) => supabase.from('league_transfer_requests').update({ status, responded_at: now(), ...extra }).eq('id', id).eq('status', 'pending').select('id')
export const acceptTransferRequestRpc = (id, managerId) => supabase.rpc('accept_league_transfer_request', { p_request_id: id, p_manager_id: managerId })
export const deleteUnreadNotificationByDedupe = (managerId, dedupe) => supabase.from('notifications').delete().eq('manager_id', managerId).eq('dedupe_key', dedupe).is('read_at', null)

// ── 加入聯盟（原 lib/server/leagueJoin.js）──
export const findLeagueStatus = (leagueId) => leagueRepo.getStatus(leagueId)
export const findLeagueSettings = (leagueId) => leagueRepo.getSettings(leagueId)
export const findFinalizedIfAny = (leagueId) => supabase.from('league_finalized_status').select('league_id').eq('league_id', leagueId).maybeSingle()
export const listPendingInviteManagerIds = (leagueId) => supabase.from('league_invites').select('manager_id').eq('league_id', leagueId).eq('status', 'pending')
// 名額檢查＋新增成員在資料庫函式的同一個交易內（#112）
export const joinLeagueRpc = (leagueId, managerId) => supabase.rpc('join_league', { p_league_id: leagueId, p_manager_id: managerId })
export function listPendingJoinRequestIds(leagueId, managerId = null) {
  let q = supabase.from('league_join_requests').select('id, manager_id').eq('league_id', leagueId).eq('status', 'pending')
  if (managerId) q = q.eq('manager_id', managerId)
  return q
}
export const settleJoinRequests = (ids, status, decidedAt) => supabase.from('league_join_requests').update({ status, decided_at: decidedAt }).in('id', ids).eq('status', 'pending')

// ── 續開聯盟（原 lib/server/leagueRenew.js）──
export const findMemberRole = (leagueId, managerId) => supabase.from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', managerId).maybeSingle()
export const findLeagueRenewedFrom = (oldLeagueId) => supabase.from('league_settings').select('league_id, league_name').eq('renewed_from', oldLeagueId).maybeSingle()
export const findLeagueStatusRow = (leagueId) => supabase.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle()
export const findAllLeagueSettings = (leagueId) => supabase.from('league_settings').select('*').eq('league_id', leagueId).single()
export const listMembersWithRole = (leagueId) => supabase.from('league_members').select('manager_id, nickname, role').eq('league_id', leagueId)
export const listCategoryWeights = (leagueId) => supabase.from('league_stat_category_weights').select('category_type, category_name, weight').eq('league_id', leagueId)

// ── 建立聯盟額度帳本（原 lib/server/leagueQuota.js；只開放 service role）──
export const syncQuotaRpc = (managerId) => supabase.rpc('sync_league_quota', { p_manager_id: managerId })
export const findQuotaBalance = (managerId) => supabase.from('league_quota_balance').select('balance').eq('manager_id', managerId).maybeSingle()
// withCreatedBy = false：created_by 欄位還沒建（尚未執行 20261230 SQL）時用
export const listQuotaLedger = (managerId, limit, withCreatedBy = true) => supabase
  .from('league_quota_ledger')
  .select(withCreatedBy ? 'id, delta, reason, league_id, note, created_at, created_by' : 'id, delta, reason, league_id, note, created_at')
  .eq('manager_id', managerId)
  .order('created_at', { ascending: false })
  .limit(limit)
export const consumeQuotaRpc = (managerId) => supabase.rpc('consume_league_quota', { p_manager_id: managerId })
export const attachQuotaLedgerToLeague = (ledgerId, leagueId) => supabase.from('league_quota_ledger').update({ league_id: leagueId }).eq('id', ledgerId)
export const refundQuotaRpc = (ledgerId, note) => supabase.rpc('refund_league_quota', { p_ledger_id: ledgerId, p_note: note })
export const findManagerIdOnly = (managerId) => supabase.from('managers').select('manager_id').eq('manager_id', managerId).maybeSingle()
export const insertQuotaLedger = (row) => supabase.from('league_quota_ledger').insert(row)
export const searchManagersByNameOrEmail = (like, limit) => supabase.from('managers').select('manager_id, name, email_address').or(`name.ilike.${like},email_address.ilike.${like}`).order('name', { ascending: true }).limit(limit)
export const listQuotaLedgerManagerIdsPage = (from) => supabase.from('league_quota_ledger').select('manager_id').order('created_at', { ascending: true }).range(from, from + 999)
export const listManagersWithEmail = (ids) => supabase.from('managers').select('manager_id, name, email_address').in('manager_id', ids)
export const listQuotaLedgerDeltasPage = (ids, from) => supabase.from('league_quota_ledger').select('manager_id, delta, reason').in('manager_id', ids).order('created_at', { ascending: true }).range(from, from + 999)
