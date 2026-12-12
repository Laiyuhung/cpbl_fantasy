import 'server-only'
// 先發打序「依場次」用的共用小工具（後台打序頁的 API 用）。
import { kindCodeOf, SIM_REMARK, CURRENT_TABLE } from '../shared/cpblScheduleTables.js'

export const isMissingColumn = (e) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .*(does not exist|schema cache)/i.test(String(e.message || '')))

/** 某天的一軍／春訓比賽（排除二軍、延賽、模擬賽程），依開賽時間排序。 */
export async function majorGamesOn(supabase, date) {
  const { data, error } = await supabase.from(CURRENT_TABLE).select('game_no, time, away, home, stage, major_game, remark, is_postponed').eq('date', date).eq('is_postponed', false).order('time', { ascending: true }).order('game_no', { ascending: true })
  if (error) throw error
  const seen = new Set()
  return (data || []).filter((g) => g.remark !== SIM_REMARK && kindCodeOf(g) !== 'D').filter((g) => (seen.has(g.game_no) ? false : seen.add(g.game_no))).map((g) => ({ game_no: g.game_no, time: g.time, away: g.away, home: g.home }))
}

/** 這隊這天所有場次編號（小到大）。 */
export const teamGameNos = (games, team) => games.filter((g) => g.away === team || g.home === team).map((g) => g.game_no).sort((a, b) => a - b)

/** 資料列是否屬於這場（舊資料沒有場次：只有一場就歸它；雙重賽歸第一場）。 */
export const rowBelongsTo = (row, gameNo, games) => {
  if (row.game_no === gameNo) return true
  if (row.game_no != null && row.game_no !== undefined) return false
  const nos = teamGameNos(games, row.team)
  return nos.length === 0 || nos[0] === gameNo
}
