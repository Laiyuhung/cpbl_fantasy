// Waiver 球員的解凍日（off_waiver）已經是台灣時間「今天」或更早 → 當天 00:00 起系統就在處理申請，
// 不能再送出新的 Waiver 申請（要在解凍日之前申請）。
export function taiwanToday() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export function isWaiverClosed(offWaiver) {
  if (!offWaiver) return false
  const d = String(offWaiver).slice(0, 10) // 'YYYY-MM-DD' 或 ISO 字串的日期部分
  return d <= taiwanToday()
}

export const WAIVER_CLOSED_TEXT = '今天是這位球員的 Waiver 處理日，已不能再申請'
