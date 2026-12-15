// 每週異動（Add）上限的共用小工具。

/** 聯盟設定 max_acquisitions_per_week → 數字；'No maximum'／空／非數字＝沒有上限（Infinity） */
export function parseAcquisitionLimit(value) {
  if (value === null || value === undefined) return Infinity
  const n = parseInt(String(value).trim(), 10)
  return Number.isNaN(n) ? Infinity : n
}

/** 'M/D - M/D'（畫面上「本週區間」的標籤）；缺開始或結束回空字串 */
export function formatWeekRange(start, end) {
  if (!start || !end) return ''
  const s = new Date(start)
  const e = new Date(end)
  return `${s.getMonth() + 1}/${s.getDate()} - ${e.getMonth() + 1}/${e.getDate()}`
}
