import { fromDotDate, toDotDate } from './startScoringOptions.js'
import { addTaiwanDays, taiwanToday } from './taiwanDate.js'

// 建立聯盟、續開聯盟的「截止日」（issue #507）：
//   · 最晚可選開始計分日（lastOptionDate）＝建立／續開表單「開始計分日」下拉選單裡最晚的那一天（startScoringOptions.js 的 options）。
//   · 截止日（cutoffDate）＝ lastOptionDate 往前推 CREATE_CUTOFF_DAYS 天；台灣今天 ≥ 截止日就停止建立與續開（含截止日當天）。
//   · 加入公開聯盟另外用 pastLastOption：台灣今天 > lastOptionDate（注意是「大於」，沒有往前推 5 天）才收掉入口。
// 全部用台灣日期（YYYY-MM-DD 字串比較），不用本地時區的 Date 運算。

export const CREATE_CUTOFF_DAYS = 5

const MS_PER_DAY = 24 * 60 * 60 * 1000
// fromDotDate 遇到不存在的日期（例如 2027.13.40）會丟 RangeError；這裡當作無效，不讓一筆壞資料拖垮整個檢查
const safeFromDot = (o) => { try { return fromDotDate(o) } catch { return null } }
const isoToUtcMs = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))

/**
 * @param {{ options: string[], today?: string, cutoffDays?: number }} p
 *   options：開始計分日的可選日期（'YYYY.M.D'，loadStartScoringOptions 的 options）；today：台灣日期 'YYYY-MM-DD'
 * @returns {{
 *   cutoffDate: string|null, lastOptionDate: string|null,
 *   closed: boolean, pastLastOption: boolean, daysLeft: number, reason: 'open'|'season-closed'|'no-options'
 * }}
 *   · closed：建立與續開是否已截止（options 空＝沒有可選日期，視為關閉，reason 'no-options'）
 *   · pastLastOption：是否已過最晚可選日（給「加入公開聯盟」入口用）；沒有可選日期時不知道賽季，回 false（不收掉加入入口）
 *   · daysLeft：距離截止日還有幾天（開放中 ≥ 1；已截止 0）
 */
export function createCutoff({ options, today = taiwanToday(), cutoffDays = CREATE_CUTOFF_DAYS } = {}) {
  const dates = (Array.isArray(options) ? options : []).map(safeFromDot).filter(Boolean).sort()
  if (dates.length === 0) {
    return { cutoffDate: null, lastOptionDate: null, closed: true, pastLastOption: false, daysLeft: 0, reason: 'no-options' }
  }
  const lastOptionDate = dates[dates.length - 1]
  const cutoffDate = addTaiwanDays(lastOptionDate, -cutoffDays)
  const closed = today >= cutoffDate
  const pastLastOption = today > lastOptionDate
  const daysLeft = closed ? 0 : Math.round((isoToUtcMs(cutoffDate) - isoToUtcMs(today)) / MS_PER_DAY)
  return { cutoffDate, lastOptionDate, closed, pastLastOption, daysLeft, reason: closed ? 'season-closed' : 'open' }
}

/** 截止後給使用者看的說明。what：'建立'、'續開'、'建立與續開'。 */
export function createClosedMessage(cutoff, what = '建立與續開') {
  if (cutoff?.reason === 'no-options' || !cutoff?.cutoffDate) {
    return `目前沒有可選的開始計分日（賽季的週次表尚未建立），暫時無法${what}聯盟，請稍後再試或聯絡管理員。`
  }
  return `本賽季已停止${what}聯盟：最晚開始計分日是 ${toDotDate(cutoff.lastOptionDate)}，從它的前 ${CREATE_CUTOFF_DAYS} 天（${toDotDate(cutoff.cutoffDate)}）起不再${what}聯盟，請等下個賽季開放。`
}

/** 過了最晚可選開始計分日之後，加入聯盟被擋時給使用者看的說明（#507）。 */
export function joinClosedMessage(cutoff) {
  const last = cutoff?.lastOptionDate ? `（最晚開始計分日 ${toDotDate(cutoff.lastOptionDate)} 已過）` : ''
  return `本賽季已停止加入聯盟${last}：邀請連結、公開加入與管理員核准申請都不再開放，請等下個賽季開放。`
}

/** 快截止時的小提醒（截止前 CREATE_CUTOFF_DAYS 天內才有）；不需要提醒回 ''。 */
export function createCutoffHint(cutoff) {
  if (!cutoff || cutoff.closed || !cutoff.cutoffDate) return ''
  if (cutoff.daysLeft > CREATE_CUTOFF_DAYS) return ''
  return `${cutoff.daysLeft} 天後（${toDotDate(cutoff.cutoffDate)} 起）停止建立與續開聯盟。`
}
