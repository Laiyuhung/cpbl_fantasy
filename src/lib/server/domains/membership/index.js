import 'server-only'
// 成員、邀請、加入申請領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getInviteLink, joinLeague, getJoinStatus, getMyInvite, respondToMyInvite,
  listJoinRequests, decideJoinRequest, listInvites, manageInvites,
  removeMember, updateNickname, assertRoleChangeInput, changeMemberRole,
  getRenewInfo, getCreateLeagueQuota, listMyLeagues, getManagerLeagueHistory, transferLeagueManager,
  findTransferTarget, listTransferRequests, createTransferRequest, cancelTransferRequest, cancelTeamTransferRequests,
  getMyTransferRequest, respondToMyTransferRequest, TRANSFER_REQUEST_DAYS,
} from './service'
