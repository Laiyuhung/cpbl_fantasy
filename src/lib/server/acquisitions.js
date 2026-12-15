import 'server-only'
import { getLeagueWeek } from '@/lib/server/leagueSchedule'
import { loadAddWindow } from '@/lib/server/addWindow'
import { parseAcquisitionLimit, formatWeekRange } from '@/lib/shared/acquisitions'
import { taiwanDayStart, taiwanDayEnd } from '@/lib/shared/taiwanDate'

// 每週異動（Add）次數：上限、本週區間、已用次數的唯一算法。
//   上限 = 聯盟設定 max_acquisitions_per_week × 區間倍數（見 addWindow.js）；'No maximum' 一律用 Infinity 表示「沒有上限」
//   次數 = 這段區間內的 ADD 與 WAIVER ADD（台灣時間日界線）
//   季前：沒有上限；休賽期：上限 0

/**
 * 今天（date）的異動區間與上限，不查次數。回傳
 * { week, isPreSeason, isOffSeason, baseLimit, limit, window: {start,end,multiplier}|null, range, error }
 * limit：季前＝Infinity、休賽期＝0、其餘＝baseLimit × 倍數。error：週次查詢真的失敗時才有。
 */
export async function getAcquisitionWindow(supabase, { leagueId, date, maxAcquisitionsPerWeek }) {
  const baseLimit = parseAcquisitionLimit(maxAcquisitionsPerWeek)
  const w = await getLeagueWeek(supabase, leagueId, date)
  if (w.isPreSeason) return { week: null, isPreSeason: true, isOffSeason: false, baseLimit, limit: Infinity, window: null, range: 'Pre-season', error: w.error }
  if (!w.row) return { week: null, isPreSeason: false, isOffSeason: true, baseLimit, limit: 0, window: null, range: 'Off-season', error: w.error }
  const win = await loadAddWindow(supabase, w.row, date)
  return {
    week: w.row, isPreSeason: false, isOffSeason: false, baseLimit,
    limit: baseLimit === Infinity ? Infinity : baseLimit * win.multiplier,
    window: win, range: formatWeekRange(win.start, win.end), error: null,
  }
}

/** 區間內每位經理人的 ADD／WAIVER ADD 次數 { [managerId]: n }。回傳 { counts, error }。 */
export async function countAcquisitions(supabase, { leagueId, managerIds, window }) {
  const counts = Object.fromEntries(managerIds.map((id) => [String(id), 0]))
  if (!window) return { counts, error: null }
  const { data, error } = await supabase
    .from('transactions')
    .select('manager_id')
    .eq('league_id', leagueId)
    .in('manager_id', managerIds)
    .in('transaction_type', ['ADD', 'WAIVER ADD'])
    .gte('transaction_time', taiwanDayStart(window.start).toISOString())
    .lte('transaction_time', taiwanDayEnd(window.end).toISOString())
  if (error) return { counts, error }
  for (const row of data || []) {
    const id = String(row.manager_id)
    counts[id] = (counts[id] || 0) + 1
  }
  return { counts, error: null }
}

/**
 * 窗口＋次數一次拿：getAcquisitionWindow 的欄位，再加 usage { [managerId]: n } 與 remaining(managerId)。
 * strict: true 時，週次或次數的資料庫錯誤會丟出（批次查詢用）；預設忽略錯誤（次數當 0），和原本單人查詢一樣。
 */
export async function getAcquisitionUsage(supabase, { leagueId, managerIds, date, maxAcquisitionsPerWeek, strict = false }) {
  const w = await getAcquisitionWindow(supabase, { leagueId, date, maxAcquisitionsPerWeek })
  if (w.error && strict) throw w.error
  const { counts, error } = await countAcquisitions(supabase, { leagueId, managerIds, window: w.window })
  if (error && strict) throw error
  if (error) console.error('[acquisitions] 讀取異動次數失敗：', error.message || error)
  return { ...w, usage: counts, remaining: (managerId) => (w.limit === Infinity ? Infinity : Math.max(0, w.limit - (counts[String(managerId)] || 0))) }
}
