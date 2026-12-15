// 把任何錯誤轉成「給使用者看的中文訊息」。
//   · 訊息本身已經是中文（我們自己丟的錯）→ 原樣回傳
//   · 資料庫（Postgres／PostgREST）或網路的英文技術訊息 → 依錯誤碼／內容換成中文說明
//   · 都對不上 → 用呼叫端給的中文預設訊息（沒給就用通用訊息）
// 原始英文訊息一律印在伺服器 log（console.error）；showRaw 為 true 時（站內管理員用的 API）會附在中文後面方便除錯。

const HAS_CJK = /[\u4e00-\u9fff]/
const DEFAULT_MESSAGE = '伺服器發生錯誤，請稍後再試'

const BY_CODE = {
  '23505': '資料已經存在，不能重複新增',
  '23503': '相關的資料不存在或仍被使用中，無法完成這個操作',
  '23502': '缺少必要的欄位資料',
  '23514': '資料內容不符合規則',
  '22P02': '資料格式不正確',
  '22007': '日期格式不正確',
  '22008': '日期格式不正確',
  '42501': '沒有權限執行這個操作',
  '57014': '處理時間過長，請稍後再試',
  PGRST116: '找不到對應的資料',
  PGRST301: '登入已失效，請重新登入',
}

const BY_TEXT = [
  [/duplicate key/i, BY_CODE['23505']],
  [/foreign key/i, BY_CODE['23503']],
  [/null value in column/i, BY_CODE['23502']],
  [/invalid input syntax/i, BY_CODE['22P02']],
  [/permission denied|row-level security|not allowed/i, BY_CODE['42501']],
  [/timeout|timed out|statement canceled/i, BY_CODE['57014']],
  [/fetch failed|network|ECONNRESET|ENOTFOUND|ECONNREFUSED/i, '連線發生問題，請稍後再試'],
  [/JWT|token/i, '登入已失效，請重新登入'],
  [/not authenticated|unauthorized/i, '尚未登入，請先登入'],
  [/forbidden/i, '沒有權限執行這個操作'],
  [/does not exist|schema cache|Could not find/i, '系統資料尚未就緒，請聯絡網站管理員'],
]

export function friendlyError(err, fallback = DEFAULT_MESSAGE, showRaw = false) {
  const raw = typeof err === 'string' ? err : (err && typeof err.message === 'string' ? err.message : '')
  if (raw && HAS_CJK.test(raw)) return raw
  let out = null
  const code = err && typeof err === 'object' ? err.code : null
  if (code && BY_CODE[code]) out = BY_CODE[code]
  if (!out && raw) {
    const hit = BY_TEXT.find(([re]) => re.test(raw))
    if (hit) out = hit[1]
  }
  if (raw) console.error('[api error]', code || '', raw)
  const msg = out || (fallback && HAS_CJK.test(fallback) ? fallback : DEFAULT_MESSAGE)
  return showRaw && raw ? `${msg}（${raw}）` : msg
}

/**
 * 預期中的失敗（要回給使用者的狀態碼＋中文訊息）。伺服器端的 route、lib 都用它表示失敗：
 * withApi 會轉成 { success: false, error } 加狀態碼；loader 丟出，由呼叫端決定要擋下或降級。
 * 放在 shared（不依賴 Next），所以 shared 層的共用邏輯也能丟。
 */
export class ApiError extends Error {
  // extra：回應要多帶的欄位（例如 { code: 'INVITE_CODE_EXPIRED' }），由 withApi／errorToResponse 併進 { success:false, error }
  constructor(status, message, extra) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    if (extra) this.extra = extra
  }
}
