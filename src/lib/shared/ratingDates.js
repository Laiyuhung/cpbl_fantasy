// 玩家積分用的日期小工具（純函式，不讀時間）。日期一律是 YYYY-MM-DD 字串（台灣日期，不牽涉時區）。

/** YYYY-MM-DD 所在日曆週（週一起算）的週一日期。 */
export function isoWeekStart(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/** YYYY-MM-DD 加 n 天（n 可為負） */
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
