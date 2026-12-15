import 'server-only'

// 「這一天是聯盟的第幾週」的唯一查法（league_schedule）。
//   週次 = week_start <= 日期 <= week_end 的那一列；第 1 週開始之前是「季前」（isPreSeason），
//   季前之後卻沒有任何一週涵蓋的日期是「休賽期」（isOffSeason，例如賽季結束後）。
//   舊的週次表 schedule_date 只在「每週 Add 區間」的退回算法用（見 addWindow.js），不在這裡。
// date 是台灣日期 YYYY-MM-DD（呼叫端用 taiwanToday() 或使用者指定的日期）。
// 回傳 { row, weekNumber, start, end, weekType, isPreSeason, isOffSeason, error }：
//   row 是那一週的資料列（沒有就 null）；error 只在資料庫真的失敗時才有（查無資料不算失敗），要不要當成失敗由呼叫端決定。
const NOT_FOUND = 'PGRST116'
const realError = (error) => (error && error.code !== NOT_FOUND ? error : null)

export async function getLeagueWeek(supabase, leagueId, date, columns = 'week_number, week_start, week_end, week_type') {
  const [first, current] = await Promise.all([
    supabase.from('league_schedule').select('week_start').eq('league_id', leagueId).eq('week_number', 1).single(),
    supabase.from('league_schedule').select(columns).eq('league_id', leagueId).lte('week_start', date).gte('week_end', date).single(),
  ])
  const isPreSeason = Boolean(first.data?.week_start && date < first.data.week_start)
  const row = isPreSeason ? null : current.data || null
  return {
    row,
    weekNumber: row?.week_number ?? null,
    start: row?.week_start ?? null,
    end: row?.week_end ?? null,
    weekType: row?.week_type ?? null,
    isPreSeason,
    isOffSeason: !isPreSeason && !row,
    error: realError(first.error) || (isPreSeason ? null : realError(current.error)),
  }
}
