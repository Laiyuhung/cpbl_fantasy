// 聯盟賽程（league_schedule）的整理與驗證：前端可以帶自己算好的賽程進來，伺服器不能照單全收。
export const SCHEDULE_WEEK_TYPES = ['regular_season', 'makeup', 'playoffs', 'preparation']
export const MAX_SCHEDULE_WEEKS = 60

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isRealDate = (s) => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/**
 * 驗證並整理賽程列。回傳 { rows } 或 { error }。
 * 規則：1～60 週；週次是不重複的正整數；類型只能是 regular_season／makeup／playoffs／preparation（準備週，建立聯盟與修改設定的表單都會產生）；
 * 開始日與結束日是真實日期且開始不晚於結束；標籤是字串（最多 50 字）或沒有。
 */
export function normalizeSchedule(weeks) {
  if (!Array.isArray(weeks) || weeks.length === 0) return { error: '賽程是空的' }
  if (weeks.length > MAX_SCHEDULE_WEEKS) return { error: `賽程最多 ${MAX_SCHEDULE_WEEKS} 週` }
  const seen = new Set()
  const rows = []
  for (const w of weeks) {
    if (!w || typeof w !== 'object') return { error: '賽程格式不正確' }
    const no = w.week_number
    if (!Number.isInteger(no) || no < 1 || no > 200) return { error: '賽程的週次必須是正整數' }
    if (seen.has(no)) return { error: `賽程的第 ${no} 週重複` }
    seen.add(no)
    if (!SCHEDULE_WEEK_TYPES.includes(w.week_type)) return { error: `第 ${no} 週的類型不正確` }
    const start = String(w.week_start || '').slice(0, 10)
    const end = String(w.week_end || '').slice(0, 10)
    if (!isRealDate(start) || !isRealDate(end)) return { error: `第 ${no} 週的日期不正確` }
    if (start > end) return { error: `第 ${no} 週的開始日晚於結束日` }
    const label = w.week_label == null ? null : String(w.week_label)
    if (label !== null && label.length > 50) return { error: `第 ${no} 週的名稱太長` }
    rows.push({ week_number: no, week_type: w.week_type, week_start: start, week_end: end, week_label: label })
  }
  return { rows }
}
