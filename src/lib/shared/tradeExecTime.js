// 交易視窗「預計執行時間」：已接受的交易在審核（否決）期結束後由排程成交。
// 實際時間以交易紀錄上的 process_at 為準（接受當下＝現在＋聯盟設定的否決期限天數，見 trade/service.js 的 respondTrade）；
// 舊資料沒有 process_at 時，才用 accepted_at ＋ trade_reject_time（例如 "2 days"）推算。
// 「不審核」（No review）的聯盟沒有審核期，已經不是 accepted 的交易也不需要顯示預計時間 → 回 null。

const HOUR_MS = 60 * 60 * 1000

/** "1 day"、"2 days"、"3 days" → 小時數；格式不認得或沒設定回 null */
export function rejectTimeToHours(rejectTime) {
  const m = String(rejectTime ?? '').match(/(\d+)\s*days?/i)
  return m ? parseInt(m[1], 10) * 24 : null
}

const toValidDate = (v) => {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * 回傳預計執行的時間點（Date），或 null（不該顯示）。
 *   status        交易狀態，只有 'accepted' 才有預計執行時間
 *   tradeReview   聯盟的交易審核方式（'No review' 不顯示）
 *   processAt     交易紀錄上的 process_at（優先使用）
 *   acceptedAt    交易紀錄上的 accepted_at（沒有 process_at 時的備援）
 *   rejectTime    聯盟的否決期限設定，例如 "2 days"（備援用）
 */
export function expectedTradeExecution({ status, tradeReview, processAt, acceptedAt, rejectTime } = {}) {
  if (status !== 'accepted') return null
  if (tradeReview === 'No review') return null
  const at = toValidDate(processAt)
  if (at) return at
  const accepted = toValidDate(acceptedAt)
  const hours = rejectTimeToHours(rejectTime)
  if (!accepted || hours === null) return null
  return new Date(accepted.getTime() + hours * HOUR_MS)
}

/** 台灣時間的「YYYY/M/D HH:mm:ss」（24 小時制），不論瀏覽器在哪個時區都一樣 */
export function formatTaiwanDateTime(date) {
  const d = toValidDate(date)
  if (!d) return ''
  return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })
}
