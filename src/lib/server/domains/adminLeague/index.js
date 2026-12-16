import 'server-only'
// 後台「聯盟與經理管理」領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  listLeagues, setLeagueStatus, setTestFlag, getFinalStandings, setFinalStandings,
  listMembers, getRosters, getTransactions, listManagers,
  listQuota, adjustManagerQuota, getQuotaHistoryOf,
  previewTransfer, transferManager,
} from './service'
