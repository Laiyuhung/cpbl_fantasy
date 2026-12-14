import 'server-only'
import { AsyncLocalStorage } from 'node:async_hooks'

// 每個請求的資料庫用量統計（給 Server-Timing 用，效能 issue #31）。
// supabaseAdmin 的每一次 fetch 都會經過 countedFetch，記錄次數與累計耗時；
// withApi 在請求結束時把結果寫進 Server-Timing 標頭。
// 統計只存在請求自己的 AsyncLocalStorage 裡，不同請求不會互相混在一起。

const als = new AsyncLocalStorage()

// 已經在某個請求的統計裡（例如 players-bootstrap 在程式內直接呼叫別支 route）就沿用同一份，
// 這樣內層查詢也會算進外層請求。
export function runWithStats(fn) {
    return als.getStore() ? fn() : als.run({ queries: 0, dbMs: 0 }, fn)
}

export function getStats() {
    return als.getStore() || null
}

// 伺服器端所有 Supabase 請求預設 10 秒逾時；呼叫端自己帶了 signal 就用自己的。
// 資料庫慢的時候請求會失敗並回錯誤，而不是無限等下去把整站拖住。
export const DB_TIMEOUT_MS = 10_000
const withTimeout = (init) => (init?.signal ? init : { ...init, signal: AbortSignal.timeout(DB_TIMEOUT_MS) })

export async function countedFetch(input, init) {
    const store = als.getStore()
    if (!store) return fetch(input, withTimeout(init))
    const start = Date.now()
    try {
        return await fetch(input, withTimeout(init))
    } finally {
        store.queries += 1
        store.dbMs += Date.now() - start
    }
}

// 非 production 一律附上；production 只有帶 ?debug=1「而且是站內管理員」才附（不含任何資料內容，只有次數與毫秒）。
// 這個函式只回答「要不要查管理員身分」：production 沒帶 debug=1 就直接 false，不多花一次資料庫查詢。
export function shouldReportTiming(request) {
    if (process.env.NODE_ENV !== 'production') return true
    return wantsDebugTiming(request)
}

export function wantsDebugTiming(request) {
    try {
        return new URL(request.url).searchParams.get('debug') === '1'
    } catch {
        return false
    }
}

export function serverTimingValue(stats, totalMs) {
    const q = stats?.queries ?? 0
    const db = Math.round(stats?.dbMs ?? 0)
    return `db;desc="${q} queries";dur=${db}, total;dur=${Math.round(totalMs)}`
}
