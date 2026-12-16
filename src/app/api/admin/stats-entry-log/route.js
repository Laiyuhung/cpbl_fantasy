import { withApi, ApiError } from '@/lib/server/handler'
import { getStatsEntryLog } from '@/lib/server/domains/adminCpbl'

// 後台：某一天各場比賽、各隊的登錄狀態（唯讀視圖 stats_entry_log）。只有網站管理員。
//   GET ?date= → { data }
export const GET = withApi(async (request) => getStatsEntryLog(new URL(request.url).searchParams.get('date')),
  { access: 'siteAdmin', label: 'stats-entry-log GET', showRaw: true })

// 登錄狀態（哪場比賽哪一隊登錄過）現在是從數據本身推算的唯讀視圖 stats_entry_log
// （見 supabase/migrations/20261217_stats_entry_log_from_stats.sql）：數據寫入時帶 game_uuid、team 就算登錄，
// 不能也不需要另外寫入，所以 POST 一律回 410。
export const POST = withApi(async () => {
  throw new ApiError(410, '登錄狀態改由數據本身推算，請直接登錄數據（帶 game_uuid、team）')
}, { access: 'siteAdmin', label: 'stats-entry-log POST' })
