import { withApi } from '@/lib/server/handler'
import { listLeagues, setLeagueStatus } from '@/lib/server/domains/adminLeague'

// 後台聯盟監控（只有網站管理員）：
//   GET   → { leagues }（人數、邀請中、管理員、狀態、目前週次…）
//   PATCH { leagueId, status } → 手動改聯盟狀態
export const GET = withApi(async () => listLeagues(), { access: 'siteAdmin', label: 'admin/leagues GET', fallback: '伺服器發生錯誤' })

export const PATCH = withApi(async (request) => setLeagueStatus(await request.json()), { access: 'siteAdmin', label: 'admin/leagues PATCH', fallback: '伺服器發生錯誤' })
