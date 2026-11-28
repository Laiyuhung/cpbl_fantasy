// 週次表 schedule_week（2027 起）的共用工具：前後端都用同一份驗證，以及「從賽程產生初稿」的規則。
//   kind = 'matchup'：對戰週；kind = 'add'：異動週（Add 次數每個異動週重設）。
export const WEEK_KINDS = ['matchup', 'add']
export const WEEK_KIND_LABEL = { matchup: '對戰週', add: '異動週' }
export const ADD_RESET_DAYS = 7 // 異動週預設每 7 天重設

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY = 86400000
const toMs = (d) => Date.parse(`${d}T00:00:00Z`)
const fmt = (ms) => new Date(ms).toISOString().slice(0, 10)

export const isRealDate = (d) => DATE_RE.test(d || '') && fmt(toMs(d)) === d
export const addDays = (d, n) => fmt(toMs(d) + n * DAY)
export const daysBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY) + 1 // 含頭尾
const weekdayMon0 = (d) => (new Date(toMs(d)).getUTCDay() + 6) % 7 // 週一 = 0

/**
 * 驗證一整組週次（同一賽季、同一種類）。回傳 { errors, rowErrors, warnings }：
 *   errors    整體錯誤（有任何一個就不能儲存）
 *   rowErrors { 第幾列（0 起算，照傳入順序）: 錯誤訊息 }
 *   warnings  不擋儲存的提醒（週與週之間有空隙、編號順序和日期順序不一致）
 * matchupWeeks：驗證異動週時，用來檢查 matchup_week_id 是否存在、異動週是否落在所屬對戰週之內。
 */
export function validateWeeks(weeks, { kind, matchupWeeks = [] } = {}) {
  const errors = []
  const rowErrors = {}
  const warnings = []
  const rowErr = (i, msg) => { rowErrors[i] = rowErrors[i] ? `${rowErrors[i]}；${msg}` : msg }
  if (!Array.isArray(weeks) || weeks.length === 0) return { errors: ['至少要有一週'], rowErrors, warnings }
  const byId = new Map(matchupWeeks.map((m) => [Number(m.week_id), m]))

  weeks.forEach((w, i) => {
    const id = Number(w.week_id)
    if (!Number.isInteger(id) || id < 1) rowErr(i, '週次編號必須是正整數')
    const okStart = isRealDate(w.week_start)
    const okEnd = isRealDate(w.week_end)
    if (!okStart) rowErr(i, '開始日期不正確')
    if (!okEnd) rowErr(i, '結束日期不正確')
    if (okStart && okEnd && w.week_end < w.week_start) rowErr(i, '結束日不能早於開始日')
    if (w.label && String(w.label).length > 30) rowErr(i, '名稱最多 30 字')
    const ref = w.matchup_week_id
    const hasRef = ref !== null && ref !== undefined && ref !== ''
    if (kind === 'matchup' && hasRef) rowErr(i, '對戰週不能指定所屬對戰週')
    if (kind === 'add' && hasRef) {
      const m = byId.get(Number(ref))
      if (!m) rowErr(i, `所屬對戰週 ${ref} 不存在（請先儲存對戰週）`)
      else if (okStart && okEnd && (w.week_start < m.week_start || w.week_end > m.week_end)) rowErr(i, `超出所屬對戰週 ${ref}（${m.week_start}～${m.week_end}）`)
    }
  })

  const ids = new Map()
  weeks.forEach((w, i) => {
    const id = Number(w.week_id)
    if (!Number.isInteger(id)) return
    if (ids.has(id)) { rowErr(i, `週次編號 ${id} 重複`); rowErr(ids.get(id), `週次編號 ${id} 重複`) } else ids.set(id, i)
  })

  const valid = weeks.map((w, i) => ({ w, i })).filter(({ w }) => isRealDate(w.week_start) && isRealDate(w.week_end) && w.week_end >= w.week_start)
  const sorted = [...valid].sort((a, b) => a.w.week_start.localeCompare(b.w.week_start))
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1]
    const cur = sorted[k]
    if (cur.w.week_start <= prev.w.week_end) {
      const msg = `和週次 ${prev.w.week_id} 的日期重疊（${prev.w.week_start}～${prev.w.week_end}）`
      rowErr(cur.i, msg)
      rowErr(prev.i, `和週次 ${cur.w.week_id} 的日期重疊`)
    } else {
      const gap = daysBetween(prev.w.week_end, cur.w.week_start) - 2
      if (gap > 0) warnings.push(`週次 ${prev.w.week_id}（到 ${prev.w.week_end}）與週次 ${cur.w.week_id}（從 ${cur.w.week_start}）之間空了 ${gap} 天`)
    }
  }
  const idOrder = sorted.map((s) => Number(s.w.week_id))
  if (idOrder.some((id, k) => k > 0 && id < idOrder[k - 1])) warnings.push('週次編號的順序和日期順序不一致')

  if (Object.keys(rowErrors).length > 0) errors.push(`有 ${Object.keys(rowErrors).length} 列需要修正`)
  return { errors, rowErrors, warnings }
}

/**
 * 從例行賽的第一天、最後一天產生對戰週初稿：
 *   第 1 週從開幕日起、到「開幕後的第一個週日」；開幕日若不是週一，就延長到下一個週日（跟 2026 一樣，開幕週比較長）。
 *   之後每週一到週日，最後一週到賽程最後一天所在的週日。
 */
export function suggestMatchupWeeks(firstDate, lastDate) {
  if (!isRealDate(firstDate) || !isRealDate(lastDate) || lastDate < firstDate) return []
  const weeks = []
  let start = firstDate
  const firstOffset = weekdayMon0(firstDate)
  let end = addDays(firstDate, firstOffset === 0 ? 6 : 13 - firstOffset)
  for (let id = 1; start <= lastDate; id++) {
    weeks.push({ week_id: id, week_start: start, week_end: end, label: '', matchup_week_id: null })
    start = addDays(end, 1)
    end = addDays(start, 6)
  }
  return weeks
}

/** 從對戰週產生異動週初稿：每個對戰週從第一天起每 7 天切一段（14 天 → 7 + 7；9 天 → 7 + 2）。 */
export function suggestAddWeeks(matchupWeeks) {
  const out = []
  let id = 1
  const sorted = [...matchupWeeks].sort((a, b) => a.week_start.localeCompare(b.week_start))
  for (const m of sorted) {
    for (let s = m.week_start; s <= m.week_end; s = addDays(s, ADD_RESET_DAYS)) {
      const e = addDays(s, ADD_RESET_DAYS - 1)
      out.push({ week_id: id++, week_start: s, week_end: e > m.week_end ? m.week_end : e, label: '', matchup_week_id: Number(m.week_id) })
    }
  }
  return out
}
