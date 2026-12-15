import 'server-only'
// 名單領域的對外入口：route 與其他領域只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  getRoster, getAcquisitionSummary, getOwnerships, getWatched, addDrop, addPlayer, moveRoster, dropPlayer,
  getBulkAcquisitions, getTransactions, getWeeklyIp,
  addWaiverClaim, listMyClaims, cancelClaim, reorderClaims, watchPlayer, unwatchPlayer,
} from './service'
