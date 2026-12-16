import { withApi } from '@/lib/server/handler'
import { insertPitchingStats } from '@/lib/server/domains/adminCpbl'

// 後台數據登錄：寫入投球數據。只有網站管理員（舊網址 /api/pitching-insert 轉接到這裡）。
//   POST { records: [...], table?: 'pitching_stats' | 'pitching_stats_2025' } → { count }
//   POST { text, date, isMajor }（舊格式：整段文字，伺服器解析）→ {}
//   這場這一隊已經登錄過回 409。
export const POST = withApi(async (request) => insertPitchingStats(await request.json()),
  { access: 'siteAdmin', label: 'stats-entry/pitching' })
