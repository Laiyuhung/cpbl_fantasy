import { withApi } from '@/lib/server/handler'
import { insertBattingStats } from '@/lib/server/domains/adminCpbl'

// 後台數據登錄：寫入打擊數據。只有網站管理員（舊網址 /api/batting-insert 轉接到這裡）。
//   POST { records: [...], table?: 'batting_stats' | 'batting_stats_2025' } → { count }
//   這場這一隊已經登錄過回 409。
export const POST = withApi(async (request) => insertBattingStats(await request.json()),
  { access: 'siteAdmin', label: 'stats-entry/batting' })
