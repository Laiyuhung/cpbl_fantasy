// 中職賽程放在哪張表：2026 賽季還在舊的 cpbl_schedule_2026，其他年度（2027 起）放新的 cpbl_schedule。
// 之後 2026 的資料搬進新表、所有功能都改讀新表時，只要把 LEGACY_YEARS 清空即可。
export const LEGACY_YEARS = [2026]
export const LEGACY_TABLE = 'cpbl_schedule_2026'
export const CURRENT_TABLE = 'cpbl_schedule'

export const tableForYear = (year) => (LEGACY_YEARS.includes(Number(year)) ? LEGACY_TABLE : CURRENT_TABLE)
export const tableForDate = (dateStr) => tableForYear(String(dateStr || '').slice(0, 4))

/** [from, to]（含）涵蓋的年度所對應的資料表，不重複。 */
export function tablesForRange(from, to) {
  const y1 = Number(String(from).slice(0, 4))
  const y2 = Number(String(to).slice(0, 4))
  const set = new Set()
  for (let y = y1; y <= y2; y++) set.add(tableForYear(y))
  return [...set]
}

export const CPBL_TEAMS = ['統一獅', '中信兄弟', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹']
export const STAGES = ['regular_season', 'spring_training']

/** 官網 box 頁的賽事代碼：A＝一軍、G＝熱身賽（春訓）、D＝二軍（stage=spring_training→G、major_game=false→D、其餘→A）。 */
export const kindCodeOf = (g) => (g.stage === 'spring_training' ? 'G' : g.major_game === false ? 'D' : 'A')
