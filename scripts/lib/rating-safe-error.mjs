// 啟用前檢查（#498）的「安全錯誤摘要」：把任何錯誤轉成「安全、有意義、不含敏感資訊」的說明（#521）。
//
// 為什麼要有這個（審查發現）：pg 與 Node 的錯誤訊息可能含連線字串（帳號、密碼、主機）、被執行的 SQL、token、金鑰、檔案路徑。
//   以前只取訊息第一行、截斷到 200 字元，短 SQL、連線網址、密碼仍會原樣進 queryErrors 與報告（stdout、stderr、--out 檔）。
// 做法：**完全不輸出原始 error.message、stack、detail、hint、query、where、檔案路徑**。只輸出兩樣東西：
//   1. code：已知的錯誤代碼（PostgreSQL SQLSTATE 5 碼且屬於下面列出的代碼或類別，或 BY_NODE 清單裡的 Node／TLS 代碼）。
//      只看格式還不夠：任何 E 開頭的大寫字串、任何 5 碼大寫英數都符合格式（例如 'EXAMPLE_SECRET_KEY_123'、'ABCDE'），
//      所以改成白名單，不認得的代碼一律不輸出（#528）。
//   2. summary：從「內建的固定說明清單」挑出來的繁體中文說明；沒有對應就用通用說明。
//   訊息文字只用來「分類」（例如判斷是不是 RLS 擋住、是不是逾時），絕不會被輸出。
// 純函式、沒有相依，可在測試直接 import。

const SQLSTATE = /^[0-9A-Z]{5}$/

// PostgreSQL SQLSTATE 的固定說明（完整代碼）
const BY_SQLSTATE = {
  '42501': '權限不足',
  '42P01': '資料表或檢視不存在',
  '42883': '函式不存在',
  '42703': '欄位不存在',
  '3F000': 'schema 不存在',
  '57014': '查詢逾時或被取消',
  '28P01': '認證失敗（帳號或密碼不正確）',
  '28000': '認證失敗',
  '25006': '唯讀交易中不允許寫入',
  '25P02': '交易已中止（前一個查詢失敗）',
  '40001': '交易衝突（可重試）',
  '40P01': '發生死結（可重試）',
  '53300': '連線數已滿',
  '57P01': '資料庫正在關閉',
  '57P03': '資料庫尚未就緒',
}
// SQLSTATE 的類別（前兩碼）
const BY_CLASS = {
  '08': '連線失敗',
  '22': '資料格式錯誤',
  '23': '資料約束錯誤',
  '25': '交易狀態錯誤',
  '28': '認證失敗',
  '40': '交易衝突（可重試）',
  '42': '語法或物件錯誤',
  '53': '資源不足',
  '54': '超出資料庫限制',
  '57': '操作被中止或資料庫無法使用',
  '58': '系統錯誤',
  XX: '資料庫內部錯誤',
  P0: '資料庫函式錯誤',
}
// Node／TLS 的錯誤代碼
const BY_NODE = {
  ECONNREFUSED: '連線被拒絕',
  ENOTFOUND: '找不到主機（網址或網路有問題）',
  EAI_AGAIN: '網域名稱解析暫時失敗',
  ETIMEDOUT: '連線逾時',
  ECONNRESET: '連線被中斷',
  EPIPE: '連線被中斷',
  EHOSTUNREACH: '網路無法連到主機',
  ENETUNREACH: '網路無法連到主機',
  EACCES: '沒有權限讀寫檔案',
  ENOENT: '找不到檔案或資料夾',
  EISDIR: '路徑是資料夾',
  ENOSPC: '磁碟空間不足',
  EROFS: '檔案系統唯讀',
  DEPTH_ZERO_SELF_SIGNED_CERT: '憑證驗證失敗',
  SELF_SIGNED_CERT_IN_CHAIN: '憑證驗證失敗',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: '憑證驗證失敗',
  CERT_HAS_EXPIRED: '憑證驗證失敗',
  ERR_TLS_CERT_ALTNAME_INVALID: '憑證驗證失敗',
}

export const GENERIC_SUMMARY = '查詢失敗（未知錯誤）'
export const GENERIC_CONNECT_SUMMARY = '連線失敗（未知錯誤）'
export const GENERIC_FILE_SUMMARY = '檔案操作失敗（未知錯誤）'

/** 所有「可能被輸出」的說明（報告端只接受這份清單內的文字，其他一律換成通用說明） */
export const KNOWN_SUMMARIES = new Set([
  ...Object.values(BY_SQLSTATE), ...Object.values(BY_CLASS), ...Object.values(BY_NODE),
  '受列級安全（RLS）限制，無法讀取', '連線或查詢逾時', '連線中斷', '認證失敗', '權限不足', '物件不存在',
  GENERIC_SUMMARY, GENERIC_CONNECT_SUMMARY, GENERIC_FILE_SUMMARY,
])

/** SQLSTATE 只接受「有固定說明的完整代碼」或「類別（前兩碼）在 BY_CLASS 裡」的代碼 */
const isKnownSqlState = (c) => SQLSTATE.test(c) && (Object.hasOwn(BY_SQLSTATE, c) || Object.hasOwn(BY_CLASS, c.slice(0, 2)))

/**
 * 代碼白名單（#528）：只有已知的 SQLSTATE（見 isKnownSqlState）或 BY_NODE 的鍵才算代碼，其他字串一律 null。
 * 這樣就算有人把 token、金鑰塞進 error.code，只要不是清單裡的固定代碼，就不會被印出來。
 */
export const safeCode = (c) => (typeof c === 'string' && (isKnownSqlState(c) || Object.hasOwn(BY_NODE, c)) ? c : null)

/**
 * 錯誤 → { code, summary }。summary 一定來自內建清單；code 只有白名單內的代碼或 null。
 * fallback：沒有任何線索時用的通用說明（連線階段用 GENERIC_CONNECT_SUMMARY、檔案操作用 GENERIC_FILE_SUMMARY）。
 */
export function safeErrorSummary(err, { fallback = GENERIC_SUMMARY } = {}) {
  const code = safeCode(err?.code)
  // 訊息只用來分類，絕不輸出
  const text = typeof err?.message === 'string' ? err.message : ''
  if (code && BY_NODE[code]) return { code, summary: BY_NODE[code] }
  if (code && BY_SQLSTATE[code]) {
    if (code === '42501' && /row-level security/i.test(text)) return { code, summary: '受列級安全（RLS）限制，無法讀取' }
    return { code, summary: BY_SQLSTATE[code] }
  }
  if (code && BY_CLASS[code.slice(0, 2)]) return { code, summary: BY_CLASS[code.slice(0, 2)] }
  // 沒有（可辨識的）代碼：用訊息分類，只決定要用哪一句內建說明
  if (/row-level security/i.test(text)) return { code, summary: '受列級安全（RLS）限制，無法讀取' }
  if (/password authentication|authentication failed/i.test(text)) return { code, summary: '認證失敗' }
  if (/timeout|timed out/i.test(text)) return { code, summary: '連線或查詢逾時' }
  if (/terminated unexpectedly|connection (closed|ended|terminated)/i.test(text)) return { code, summary: '連線中斷' }
  if (/permission denied/i.test(text)) return { code, summary: '權限不足' }
  if (/does not exist/i.test(text)) return { code, summary: '物件不存在' }
  return { code, summary: fallback }
}

/** 給人看的一行：說明（代碼）。例如「權限不足（42501）」 */
export function formatSafeError(err, opts) {
  const { code, summary } = safeErrorSummary(err, opts)
  return code ? `${summary}（${code}）` : summary
}

/**
 * 已經整理過的 { code, summary }（queryErrors 的元素）→ 一行。報告端用這個：不信任 summary 欄位，不在內建清單內的一律換成通用說明；
 * 不認得的欄位（例如有人傳了 message）完全忽略。
 */
export function describeSafe(entry) {
  const summary = typeof entry?.summary === 'string' && KNOWN_SUMMARIES.has(entry.summary) ? entry.summary : GENERIC_SUMMARY
  const code = safeCode(entry?.code)
  return code ? `${summary}（${code}）` : summary
}
