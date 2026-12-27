import 'server-only'
// 成員、邀請、加入申請領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getInviteLink, joinLeague, getJoinStatus, getMyInvite, respondToMyInvite,
  listJoinRequests, decideJoinRequest, listInvites, manageInvites,
  removeMember, updateNickname, assertRoleChangeInput, changeMemberRole,
  getRenewInfo, getCreateLeagueQuota, listMyLeagues, getManagerLeagueHistory, transferLeagueManager,
  findTransferTarget, listTransferRequests, createTransferRequest, cancelTransferRequest, cancelTeamTransferRequests,
  getMyTransferRequest, respondToMyTransferRequest, TRANSFER_REQUEST_DAYS, getTransferAvailability,
} from './service'
// 加入、續開、建立聯盟額度的共用函式：還沒遷移的 league-settings route 與後台（adminLeague）額度管理用
export { loadReservedIds } from './join'
export { isLeagueAdminOf, checkRenewable, isMissingSchema, RENEW_SQL_HINT } from './renew'
export {
  getQuotaBalance, getQuotaHistory, consumeQuota, attachQuotaToLeague, refundQuota,
  adjustQuota, listQuotaManagers, parseAdjustment, isUuid as isQuotaUuid, MAX_QUOTA_ADJUST, QUOTA_REASON_LABEL,
} from './quota'
