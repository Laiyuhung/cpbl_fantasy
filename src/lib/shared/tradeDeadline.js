import { taiwanDateOfMs } from './taiwanDate.js'
// 交易截止日（前後端共用）。
//   · 值的格式是英文日期字串 'August 8, 2027'（存在 league_settings.trade_end_date），或 'No trade deadline'；畫面上會翻成中文。
//   · 「這天之後不能再交易」：截止日當天（台灣時間）還可以，過了當天 24:00 就不行。
//     已經接受（accept）但還沒履行的交易，過了截止日也不會履行（資料庫的 process_accepted_trades／auto_cancel_expired_trades 會處理，
//     網站 API 在提出、接受交易時也會擋）。
//   · 判斷一律用「台灣日期」，和資料庫一致（不看伺服器或瀏覽器所在的時區）。
export const NO_TRADE_DEADLINE = 'No trade deadline'

// 2027 賽季的交易截止日選項：2026 的日期（6/15、7/1、7/15、8/1、8/7、8/15、8/30）換成 2027 年最接近的週日
export const TRADE_DEADLINE_OPTIONS = [
  NO_TRADE_DEADLINE,
  'June 13, 2027', 'July 4, 2027', 'July 18, 2027', 'August 1, 2027', 'August 8, 2027', 'August 15, 2027', 'August 29, 2027',
]
export const DEFAULT_TRADE_DEADLINE = 'August 8, 2027'

const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 }

/** 'August 8, 2027' → '2027-08-08'；'No trade deadline'、空值、格式不對、不存在的日期回 null（＝沒有截止日） */
export function parseTradeDeadline(value) {
  if (typeof value !== 'string') return null
  const m = value.trim().match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/)
  const month = m && MONTHS[m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()] // 月份不分大小寫（資料庫的解析也不分）
  if (!m || !month) return null
  const [mo, d, y] = [month, Number(m[2]), Number(m[3])]
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null
}

/** 台灣今天的日期 'YYYY-MM-DD' */
export const taiwanToday = (now = Date.now()) => taiwanDateOfMs(now)

/** 交易截止日已經過了嗎？（台灣日期的今天 > 截止日；截止日當天還沒過。沒有截止日、格式看不懂 → false） */
export function isTradeDeadlinePassed(value, now = Date.now()) {
  const deadline = parseTradeDeadline(value)
  return deadline !== null && taiwanToday(now) > deadline
}

/** 設定值是不是允許的選項（伺服器端用，不能只靠下拉選單） */
export const isAllowedTradeDeadline = (value) => TRADE_DEADLINE_OPTIONS.includes(value)

export const TRADE_DEADLINE_PASSED_MESSAGE = '已超過交易截止日，無法再交易'
