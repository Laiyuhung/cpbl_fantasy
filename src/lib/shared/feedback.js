// 意見反映：字數限制、每日上限、輸入檢查（前後端共用，真正擋的是伺服器與資料庫）
import { getTaiwanDateString, taiwanDayStart } from './taiwanDate.js'

export const FEEDBACK_DAILY_LIMIT = 5
export const MAX_SUBJECT = 80
export const MAX_BODY = 2000
export const MAX_REPLY = 2000

/** 回傳 { ok:true, subject, body } 或 { ok:false, error } */
export function validateFeedback(subject, body) {
  if (typeof subject !== 'string' || typeof body !== 'string') return { ok: false, error: '請填寫主旨與內容' }
  const s = subject.trim(), b = body.trim()
  if (!s) return { ok: false, error: '請填寫主旨' }
  if (!b) return { ok: false, error: '請填寫內容' }
  if (s.length > MAX_SUBJECT) return { ok: false, error: `主旨最多 ${MAX_SUBJECT} 字` }
  if (b.length > MAX_BODY) return { ok: false, error: `內容最多 ${MAX_BODY} 字` }
  return { ok: true, subject: s, body: b }
}

export function validateReply(reply) {
  if (typeof reply !== 'string' || !reply.trim()) return { ok: false, error: '請填寫回覆內容' }
  const r = reply.trim()
  if (r.length > MAX_REPLY) return { ok: false, error: `回覆最多 ${MAX_REPLY} 字` }
  return { ok: true, reply: r }
}

/** 「今天」（台灣時間）從什麼時候開始，ISO 字串；每日上限以台灣日期計算 */
export function taiwanDayStartIso(now = new Date()) {
  return taiwanDayStart(getTaiwanDateString(now)).toISOString()
}
