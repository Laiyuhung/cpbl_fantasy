// 使用者傳進來、要組進資料庫查詢條件的值：一律先過這裡（PostgREST 的 .or() 是字串，逗號與括號能多塞出條件）

// 球隊名稱：只允許文字、數字、空白、點與連字號（例如「統一獅」「台鋼雄鷹」），不含逗號、括號、萬用字元
export function safeTeamName(v) {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length >= 1 && t.length <= 30 && /^[\p{L}\p{N} ·.\-]+$/u.test(t) ? t : null
}

// 放進 .or()/.ilike 的搜尋字串：拿掉會改變查詢結構的字元，限制長度
export function sanitizeSearch(v, max = 50) {
  return String(v ?? '').replace(/[,()%*\\_"'`:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
export function isIsoDate(v) {
  if (typeof v !== 'string' || !ISO.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

/** 日期範圍檢查（含頭尾，上限預設 370 天，大約一季＋緩衝）；回傳 null 代表通過，否則回傳錯誤訊息 */
export function dateRangeError(from, to, maxDays = 370) {
  if (!isIsoDate(from) || !isIsoDate(to)) return '日期格式必須是 YYYY-MM-DD'
  const days = (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000
  if (days < 0) return '結束日期不可早於開始日期'
  if (days > maxDays) return `日期範圍最多 ${maxDays} 天`
  return null
}

// 推播服務的網域白名單（Web Push 訂閱的 endpoint 只會是這些）
const PUSH_HOST_SUFFIXES = ['fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com']
export function isKnownPushEndpoint(endpoint) {
  let u
  try { u = new URL(endpoint) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false
  const host = u.hostname.toLowerCase()
  return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s))
}
export const MAX_PUSH_SUBSCRIPTIONS = 10

// UUID 格式（球員、聯盟等編號）：不是這個格式就不要丟給資料庫（會變成 500）
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isUuid(v) {
  return typeof v === 'string' && UUID.test(v)
}
