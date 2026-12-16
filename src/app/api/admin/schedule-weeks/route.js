import { withApi } from '@/lib/server/handler'
import { getScheduleWeeks, replaceScheduleWeeks, delayScheduleWeeks } from '@/lib/server/domains/adminSystem'

// 後台週次管理（資料表 schedule_week，2027 起；只有網站管理員）。2026 賽季還在舊的 schedule_date / add_date，不從這裡改。規則在 domains/adminSystem。
//   GET ?season=2027            → { matchup: [...], add: [...] }（依開始日排序）
//   GET ?season=2027&range=1    → 另外附上該賽季例行賽第一天與最後一天（產生初稿用）
//   PUT { season, kind, weeks } → 整組取代該賽季、該種類的週次（先全部驗證，過了才寫入）
//   POST { season, week_id, consume_week_id?, league_ids?, dry? } → 從第 week_id 週起順延（見 delayScheduleWeeks）
export const GET = withApi(async (request) => {
  const { searchParams } = new URL(request.url)
  return getScheduleWeeks(searchParams.get('season'), { withRange: Boolean(searchParams.get('range')) })
}, { access: 'siteAdmin', label: 'admin/schedule-weeks' })

export const PUT = withApi(async (request) => replaceScheduleWeeks(await request.json()), { access: 'siteAdmin', label: 'admin/schedule-weeks' })

export const POST = withApi(async (request) => delayScheduleWeeks(await request.json()), { access: 'siteAdmin', label: 'admin/schedule-weeks' })
