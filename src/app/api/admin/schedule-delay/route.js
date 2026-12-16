import { withApi } from '@/lib/server/handler'
import { delayLegacySchedule } from '@/lib/server/domains/adminSystem'

// 舊賽程（schedule_date，2026 賽季）：第 affectedWeek 週之後的全站賽程、各聯盟賽程與對戰日期全部順延 1 週（只有網站管理員）。
// 2027 起的週次改用 /api/admin/schedule-weeks。規則在 domains/adminSystem。
//   POST { affectedWeek } → { message, affectedWeek, updated: { schedule_date, league_schedule, league_matchups, league_matchups_date_mode } }
export const POST = withApi(async (request) => {
  const body = await request.json()
  return delayLegacySchedule(body?.affectedWeek)
}, { access: 'siteAdmin', label: 'admin/schedule-delay' })
