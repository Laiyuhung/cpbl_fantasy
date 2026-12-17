// 「結果未知」的處理（#382）：請求逾時、斷線、或回 5xx 時，伺服器可能已經提交了、只是回應沒送到。
// 這時不能假設失敗，也不能直接重送一個新動作；做法是：
//   1. 每個動作產生一個 request id，逾時重送時用同一個；伺服器（資料庫函式）用它判斷「這個動作已經做過」，回「已完成」而不是做第二次。
//   2. 先重新讀取伺服器狀態，再用同一個 id 重送一次。
import { ApiClientError } from '@/lib/client/apiFetch'

export function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  // 舊瀏覽器沒有 randomUUID：用 getRandomValues 組 v4 UUID
  const b = new Uint8Array(16); globalThis.crypto.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** 結果未知：連不上／逾時（status 0）或伺服器 5xx。呼叫端自己取消（AbortError）與一般業務錯誤（4xx）不算。 */
export function isUnknownOutcome(err) {
  if (err instanceof ApiClientError) return err.status === 0 || err.status >= 500
  return err?.name === 'TypeError' || err?.name === 'TimeoutError' // fetch 斷線
}

/**
 * 執行 call()；結果未知時先 refresh()（重新讀取伺服器狀態），再用同一個 request id 重送一次。
 * call 要自己帶著同一個 requestId（每次呼叫用同一個）。
 */
export async function runWithRecovery(call, { refresh } = {}) {
  try {
    return await call()
  } catch (err) {
    if (!isUnknownOutcome(err)) throw err
    try { await refresh?.() } catch { /* 重新讀取失敗也不影響重送 */ }
    return call()
  }
}

export const UNKNOWN_OUTCOME_TEXT = '連線不穩，這個動作不確定有沒有完成。已重新讀取最新狀態，請先確認名單再決定要不要再操作。'
