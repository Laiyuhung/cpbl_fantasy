// 前端呼叫 /api 的共用傳輸層：序列化、逾時、安全解析 JSON、統一的錯誤、登入失效處理。
// 領域 client（交易、名單、選秀…）只描述「打哪支、帶什麼」，其餘都在這裡。
//
//   const data = await apiFetch('/api/trade/list', { query: { league_id } })
//   const data = await apiFetch('/api/trade/pending', { method: 'POST', body: { league_id, ... } })
//
// 成功回傳伺服器的 JSON（{ success: true, ... }）；失敗一律丟 ApiClientError，message 是中文，可直接顯示。
import { errMsg } from '@/lib/client/clientError'

export const DEFAULT_TIMEOUT_MS = 15000

export class ApiClientError extends Error {
  constructor(message, { status = 0, data = null } = {}) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.data = data
  }
}

let unauthorizedHandler = null

/** 註冊「登入失效（401）」的集中處理，例如導去登入頁。不註冊就只丟錯誤。 */
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null
}

function buildUrl(path, query) {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.append(key, String(value))
  }
  const qs = params.toString()
  if (!qs) return path
  return path + (path.includes('?') ? '&' : '?') + qs
}

function makeSignal(timeoutMs, outer) {
  const signals = []
  if (timeoutMs > 0 && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) signals.push(AbortSignal.timeout(timeoutMs))
  if (outer) signals.push(outer)
  if (signals.length === 0) return undefined
  if (signals.length === 1) return signals[0]
  return AbortSignal.any ? AbortSignal.any(signals) : signals[0]
}

/**
 * @param {string} path  例如 '/api/trade/list'
 * @param {object} [opts]
 * @param {string} [opts.method]     預設 GET；有 body 時預設 POST
 * @param {object} [opts.body]       會轉成 JSON 並帶 Content-Type
 * @param {object} [opts.query]      會轉成網址參數（undefined／null／空字串略過）
 * @param {number} [opts.timeoutMs]  逾時毫秒，預設 15000；0 表示不設逾時
 * @param {AbortSignal} [opts.signal] 呼叫端自己的取消訊號
 * @param {boolean} [opts.strict]    預設 true：回應必須 success 為真才算成功；
 *                                   回應沒有 success 欄位的舊 API 傳 false，只看 HTTP 狀態
 * @param {object} [opts.headers]    額外的標頭
 * @param {string} [opts.fallbackError] 伺服器沒給錯誤訊息時顯示的中文
 * @param {RequestCache} [opts.cache] 傳給 fetch 的快取模式（例如 'no-store'），不給就用瀏覽器預設
 * @param {boolean} [opts.keepalive] 傳給 fetch：關分頁／換頁時請求仍會送出（例如離開頁面前補跑的結算）
 */
export async function apiFetch(path, opts = {}) {
  const { body, query, timeoutMs = DEFAULT_TIMEOUT_MS, signal, strict = true, headers, fallbackError = '請求失敗，請稍後再試', cache, keepalive } = opts
  const method = opts.method || (body !== undefined ? 'POST' : 'GET')
  const init = { method, headers: { ...(headers || {}) }, signal: makeSignal(timeoutMs, signal) }
  if (cache) init.cache = cache
  if (keepalive) init.keepalive = true
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  let res
  try {
    res = await fetch(buildUrl(path, query), init)
  } catch (err) {
    if (err?.name === 'TimeoutError') throw new ApiClientError('伺服器回應太慢，請稍後再試', { status: 0 })
    if (err?.name === 'AbortError') throw err // 呼叫端自己取消的，原樣丟出讓它判斷
    throw new ApiClientError(errMsg(err, fallbackError), { status: 0 })
  }

  let data = null
  try {
    data = await res.json()
  } catch {
    // 不是 JSON（Worker 例外頁、維護頁、Cloudflare 5xx…）
    if (res.status === 401 && unauthorizedHandler) unauthorizedHandler(res)
    throw new ApiClientError(res.ok ? '伺服器回應格式錯誤，請稍後再試' : `伺服器暫時無法回應（${res.status}），請稍後再試`, { status: res.status })
  }

  const failed = !res.ok || (strict ? !data?.success : data?.success === false)
  if (failed) {
    if (res.status === 401 && unauthorizedHandler) unauthorizedHandler(res)
    throw new ApiClientError(data?.error || fallbackError, { status: res.status, data })
  }
  return data
}

/**
 * 伺服器有回應（不論成功或失敗）就回傳回應內容，只有連不上、逾時、回應不是 JSON 才丟出。
 * 給「伺服器拒絕」和「連線失敗」要顯示不同提示的畫面用：
 *   const result = await responseOf(updateNickname(...))
 *   if (result.success) { ... } else { 顯示 result.error }
 */
export async function responseOf(promise) {
  try {
    return await promise
  } catch (err) {
    if (err instanceof ApiClientError && err.data) return err.data
    throw err
  }
}
