// 週次表 schedule_week（2027 起）的共用工具：前後端都用同一份驗證，以及「從賽程產生初稿」的規則。
//   kind = 'matchup'：對戰週；kind = 'add'：異動週（Add 次數每個異動週重設）。
import { CURRENT_SEASON } from './season.js'
import { LEGACY_YEARS } from './cpblScheduleTables.js'

export const WEEK_KINDS = ['matchup', 'add']
export const WEEK_KIND_LABEL = { matchup: '對戰週', add: '異動週' }
export const ADD_RESET_DAYS = 7 // 異動週預設每 7 天重設

/**
 * 後台週次管理可以選的賽季：去年（還沒結束的補登）、今年（season.js 的 CURRENT_SEASON）與之後三年；
 * 還在舊表 schedule_date / add_date 的賽季（LEGACY_YEARS）不列。換季時跟著 CURRENT_SEASON 走，不用改頁面。
 */
export const scheduleWeekSeasons = (current = CURRENT_SEASON) =>
  [current - 1, current, current + 1, current + 2, current + 3].filter((s) => !LEGACY_YEARS.includes(s))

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

/** 預設「用掉哪一週」：預設賽制（4 隊 2 週）放得下的季後賽開始日的前一週（補賽準備週）。每個聯盟的準備週不同時，在視窗裡自己選。 */
export function defaultConsumeWeekId(weeks, playoffWeeks = 2) {
  const sorted = [...weeks].sort((a, b) => a.week_start.localeCompare(b.week_start))
  return sorted[sorted.length - 2 - playoffWeeks]?.week_id ?? null
}

/**
 * 「借下一週的日期並順延，用掉一週」（指定日期區間）：
 *   fromWeekId：從哪一週開始要延長；consumeWeekId：用掉哪一週（通常是補賽準備週，每個聯盟不一樣，由管理員選）。
 *   第 fromWeekId 週的結束日改成下一週的結束日（借下一週的日期），之後到「用掉的那一週」之前的每一週，改用「它的下一週」原本的日期
 *   （W11 用 W12、W12 用 W13…），所以區間最後一週用到被用掉那一週的日期。被用掉的那一列移除，後面的週次編號往前補（日期不變）。
 *   區間之後（季後賽等）完全不動。
 * weeks：同賽季的對戰週。
 * 回傳 { weeks（順延後全部，編號重排）, changes: [{ week_id（新編號）, from, to }], removed, renumbered: [{ from, to }] } 或 { error }。
 */
export function delayFromWeek(weeks, fromWeekId, { consumeWeekId } = {}) {
  const sorted = [...weeks].sort((a, b) => a.week_start.localeCompare(b.week_start))
  const idx = sorted.findIndex((w) => Number(w.week_id) === Number(fromWeekId))
  if (idx < 0) return { error: `找不到第 ${fromWeekId} 週` }
  const C = sorted.findIndex((w) => Number(w.week_id) === Number(consumeWeekId))
  if (C < 0) return { error: '請選擇要用掉哪一週' }
  if (C <= idx) return { error: '用掉的那一週必須在開始延長的那一週之後' }
  const slots = sorted.map((w) => [w.week_start, w.week_end])
  const next = slots.map((x) => [...x])
  next[idx] = [slots[idx][0], slots[idx + 1][1]]
  for (let k = idx + 1; k <= C - 1; k++) next[k] = [...slots[k + 1]]
  const out = []
  const changes = []
  const renumbered = []
  let newId = 0
  sorted.forEach((w, k) => {
    if (k === C) return // 用掉的那一週
    newId += 1
    out.push({ ...w, week_id: newId, week_start: next[k][0], week_end: next[k][1] })
    if (next[k][0] !== slots[k][0] || next[k][1] !== slots[k][1]) changes.push({ week_id: newId, from: slots[k], to: next[k] })
    if (Number(w.week_id) !== newId && k > C) renumbered.push({ from: Number(w.week_id), to: newId })
  })
  return { weeks: out, changes, removed: { week_id: Number(sorted[C].week_id), start: sorted[C].week_start, end: sorted[C].week_end }, renumbered }
}

// 把「全站週次表」的一次順延，套到某個已建立聯盟自己的賽程（league_schedule 的列：week_number / week_type / week_start / week_end）。
//   · 開始延長的那一週：找聯盟裡日期與全站那一週（順延前）相同的那一週；
//   · 被用掉的那一週：聯盟自己的補賽（預備）週 week_type = 'makeup'，每個聯盟不一樣，所以各自找；
//   · 找不到或順序不對就回 { skip: '原因' }，不動這個聯盟。
// 回傳 { fromWeek, consumeWeek, map:[{old_n,new_n,s,e}], changes, renumbered } ；map 是留下來的每一週「舊編號→新編號與日期」，給資料庫函式用。
export function planLeagueDelay(leagueWeeks, origFrom) {
  const rows = (leagueWeeks || []).map((w) => ({ ...w, week_id: Number(w.week_number) }))
  if (rows.length === 0) return { skip: '沒有賽程資料' }
  const same = (w) => w.week_start === origFrom.start && w.week_end === origFrom.end
  const from = rows.find(same) || rows.find((w) => w.week_start === origFrom.start)
  if (!from) return { skip: `賽程裡沒有 ${origFrom.start}～${origFrom.end} 這一週（可能開賽較晚或日期已被改過）` }
  const consume = rows.find((w) => w.week_type === 'makeup')
  if (!consume) return { skip: '這個聯盟沒有補賽（預備）週，請另外處理' }
  if (from.week_id === consume.week_id) return { skip: '要延長的就是補賽週本身' }
  if (consume.week_start < from.week_start) return { skip: '補賽週在要延長的那一週之前，這次順延影響不到它' }
  const r = delayFromWeek(rows, from.week_id, { consumeWeekId: consume.week_id })
  if (r.error) return { skip: r.error }
  // r.weeks 依開始日排序、編號連續；對回舊編號（依同樣的開始日排序、略過被用掉的那一列）
  const sortedOld = [...rows].sort((a, b) => a.week_start.localeCompare(b.week_start)).filter((w) => w.week_id !== consume.week_id)
  const map = r.weeks.map((w, i) => ({ old_n: sortedOld[i].week_id, new_n: w.week_id, s: w.week_start, e: w.week_end }))
  const changes = map
    .map((m, i) => ({ m, o: sortedOld[i] }))
    .filter(({ m, o }) => m.s !== o.week_start || m.e !== o.week_end)
    .map(({ m, o }) => ({ week_number: m.new_n, from: [o.week_start, o.week_end], to: [m.s, m.e] }))
  return { fromWeek: from.week_id, consumeWeek: consume.week_id, map, changes, renumbered: r.renumbered }
}
