// 手動登錄選秀的「登錄期限」（#503／#511；設計文件 docs/design/offline-draft.md 2.9，決定 5.2、5.9）。純函式，前後端共用。
//
//   · 表單只選日期（台灣時間），截止時間是當天 23:59；資料庫 league_settings.manual_draft_deadline 存那個時間點（timestamptz）。
//   · 期限必須晚於現在。
//   · 上限：不晚於「開始計分日前 N 天」，N ＝ max(2, 選秀後 Waiver 天數 + 1)。
//       - 2 天：與線上即時選秀「選秀時間至少在開始計分日 2 天前」一致，也避開「開始計分日前 1 天起不能送出」的硬停止。
//       - 選秀後 Waiver 天數 + 1：送出後的解凍日＝送出當天（台灣日期）＋天數＋1，所以期限內送出時，解凍日不會晚於開始計分日（決定 5.9 的選項 ②）。
//   · 這是「軟期限」：過了期限仍可儲存與送出，只做提醒（P3～P6）；這裡只負責設定時的檢查。
//   · 不像即時選秀，沒有整點／半點與同時段容量限制。
import { taiwanDateTimeToUtc, taiwanDateOfMs, addTaiwanDays } from '@/lib/shared/taiwanDate'

export const MANUAL_DEADLINE_TIME = '23:59'
/** 開始計分日前至少幾天（與即時選秀相同） */
export const MANUAL_DEADLINE_MIN_DAYS_BEFORE_START = 2

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 'YYYY-MM-DD'（台灣日期）→ 當天 23:59（台灣時間）的 ISO；格式不對回 null */
export function manualDeadlineToIso(date) {
  if (typeof date !== 'string' || !DATE_RE.test(date)) return null
  const d = taiwanDateTimeToUtc(date, MANUAL_DEADLINE_TIME)
  if (Number.isNaN(d.getTime())) return null
  // 2027-02-30 之類的日期會被 Date 自動進位，轉回來不一樣就是不存在的日期
  if (taiwanDateOfMs(d.getTime()) !== date) return null
  return d.toISOString()
}

/** 資料庫的時間點 → 台灣日期 'YYYY-MM-DD'；空值或格式不對回 '' */
export function manualDeadlineFromIso(iso) {
  if (!iso) return ''
  const ms = new Date(iso).getTime()
  return Number.isNaN(ms) ? '' : taiwanDateOfMs(ms)
}

/** '1 day'／'2 days' → 1／2；與資料庫 finish_draft_for_league 相同：取第一段數字，沒有就是 0 */
export function postDraftUnfreezeDays(value) {
  const m = /\d+/.exec(String(value ?? ''))
  return m ? parseInt(m[0], 10) : 0
}

/** 開始計分日（'YYYY.M.D'）→ 'YYYY-MM-DD'；格式不對回 null */
export function startScoringToDate(startScoringOn) {
  const m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(String(startScoringOn ?? '').trim())
  if (!m) return null
  const date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  return manualDeadlineToIso(date) ? date : null
}

/** 登錄期限最晚可以選哪一天（'YYYY-MM-DD'）；開始計分日格式不對回 null */
export function latestManualDeadlineDate({ startScoringOn, postDraftWaiverTime }) {
  const start = startScoringToDate(startScoringOn)
  if (!start) return null
  const daysBefore = Math.max(MANUAL_DEADLINE_MIN_DAYS_BEFORE_START, postDraftUnfreezeDays(postDraftWaiverTime) + 1)
  return addTaiwanDays(start, -daysBefore)
}

/**
 * 檢查登錄期限。回傳 null（通過）或 { code, message }（message 是給使用者看的中文）。
 *   date               表單的日期 'YYYY-MM-DD'（台灣）
 *   startScoringOn     開始計分日 'YYYY.M.D'
 *   postDraftWaiverTime 選秀後 Waiver 期間（'1 day' 等）
 *   now                現在（毫秒），測試用
 */
export function manualDeadlineError({ date, startScoringOn, postDraftWaiverTime, now = Date.now() }) {
  if (!date) return { code: 'REQUIRED', message: '請選擇登錄期限' }
  const iso = manualDeadlineToIso(date)
  if (!iso) return { code: 'INVALID', message: '登錄期限不是有效的日期' }
  if (new Date(iso).getTime() <= now) return { code: 'PAST', message: '登錄期限必須晚於現在' }
  const latest = latestManualDeadlineDate({ startScoringOn, postDraftWaiverTime })
  if (!latest) return { code: 'NO_START', message: '請先選擇開始計分日，才能設定登錄期限' }
  if (date > latest) {
    const n = Math.max(MANUAL_DEADLINE_MIN_DAYS_BEFORE_START, postDraftUnfreezeDays(postDraftWaiverTime) + 1)
    return { code: 'TOO_LATE', message: `登錄期限最晚是 ${latest}（開始計分日前 ${n} 天，讓選秀後的 Waiver 在開始計分日前解凍）`, latest }
  }
  return null
}

/**
 * 硬停止（決定 5.2）：開始計分日前 1 天（台灣日期）起不能送出登錄。回傳那一天 'YYYY-MM-DD'；開始計分日格式不對回 null。
 * 與資料庫 offline_draft_submit 相同（(now() at time zone 'Asia/Taipei')::date >= 開始計分日 - 1）。
 */
export function manualDraftHardStopDate(startScoringOn) {
  const start = startScoringToDate(startScoringOn)
  return start ? addTaiwanDays(start, -1) : null
}

/** 現在是否已經過了硬停止（開始計分日格式不對也當成已停止，與資料庫相同） */
export function isPastManualDraftHardStop(startScoringOn, now = Date.now()) {
  const stop = manualDraftHardStopDate(startScoringOn)
  return !stop || taiwanDateOfMs(now) >= stop
}

/** 登錄期限前幾天開始在頁面上醒目標示（與資料庫提醒 offline_draft_run_reminders 的每日提醒同一個範圍，20270184） */
export const DEADLINE_BANNER_DAYS = 7

const daysBetween = (fromDate, toDate) => Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000)

/**
 * 頁面上的「登錄期限」醒目標示。沒有要顯示（沒設定期限、已送出、離期限還超過 7 天）回 null。
 *   deadline  league_settings.manual_draft_deadline（ISO 時間點）
 *   state     'none'（尚未開始）｜'draft'（登錄中）｜'submitted'（已送出）
 *   isAdmin   管理員看到「請完成並送出」，其他成員看到「管理員還沒送出」
 *   pastHardStop  已到硬停止（開始計分日前 1 天起不能送出，isPastManualDraftHardStop）：優先於一般期限與逾期提醒；
 *                 管理員看到「無法再送出，請聯絡網站管理員」，一般成員看到「已超過登錄期限，請聯絡聯盟管理員」；
 *                 這時不能出現「仍可登錄」「請開始登錄」「請完成並送出」（事實上已經送不出去）
 * 回傳 { tone: 'warn'｜'danger', daysLeft（逾期為負數）, title, detail }。期限當天與前 1 天、逾期都是 danger（紅），前 7～2 天是 warn（黃）。
 * 用台灣日期算天數：期限是「當天 23:59」，所以期限當天 daysLeft = 0，仍是「今天 23:59 截止」。
 */
export function deadlineBanner({ deadline, state, isAdmin = false, pastHardStop = false, now = Date.now() }) {
  if (state === 'submitted') return null
  if (pastHardStop) {
    return isAdmin
      ? { tone: 'danger', daysLeft: null, hardStop: true, title: '已經不能再送出選秀結果', detail: '已經到了開始計分日的前 1 天，無法再送出登錄，請聯絡網站管理員處理' }
      : { tone: 'danger', daysLeft: null, hardStop: true, title: '已超過登錄期限', detail: '選秀結果已經不能再送出，請聯絡聯盟管理員' }
  }
  if (!deadline) return null
  const date = manualDeadlineFromIso(deadline)
  if (!date) return null
  const daysLeft = daysBetween(taiwanDateOfMs(now), date)
  if (daysLeft > DEADLINE_BANNER_DAYS) return null
  const md = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`
  const todo = state === 'draft' ? '請完成並送出選秀結果' : '請開始登錄選秀結果'
  const who = isAdmin ? todo : '管理員還沒送出選秀結果'
  if (daysLeft < 0) return { tone: 'danger', daysLeft, title: `已逾期 ${-daysLeft} 天`, detail: `登錄期限是 ${md} 23:59，${who}（過了期限仍可登錄，但請盡快完成）` }
  if (daysLeft === 0) return { tone: 'danger', daysLeft, title: '今天 23:59 是登錄期限', detail: who }
  if (daysLeft === 1) return { tone: 'danger', daysLeft, title: '登錄期限是明天', detail: `${md} 23:59 截止，${who}` }
  return { tone: 'warn', daysLeft, title: `登錄期限還有 ${daysLeft} 天`, detail: `${md} 23:59 截止，${who}` }
}
