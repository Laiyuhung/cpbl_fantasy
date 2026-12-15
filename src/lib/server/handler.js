import 'server-only'
import { NextResponse } from 'next/server'
import { friendlyError, ApiError } from '@/lib/shared/apiError'
import { runWithStats, getStats, shouldReportTiming, serverTimingValue } from '@/lib/server/requestStats'
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'

// API route 共用的包裝：統一回應格式與錯誤處理，route 裡只需要寫商業邏輯。
//
//   export const GET = withApi(async (request) => {
//     const { errorResponse } = await requireSelf(id)
//     if (errorResponse) return errorResponse        // 回傳 Response → 原樣送出
//     if (!id) throw new ApiError(400, '缺少必要欄位')  // 預期中的錯誤 → { success: false, error } + 狀態碼
//     const { data, error } = await supabase.from(...)
//     if (error) throw error                          // 其他錯誤 → friendlyError 轉中文，500
//     return { items: data }                          // 一般物件 → { success: true, items }
//   })
//
// 回應格式（和現有前端判斷 .success 的寫法相同）：
//   成功 { success: true, ...data }
//   失敗 { success: false, error }

export { ApiError }

export function ok(data = {}, init) {
  return NextResponse.json({ success: true, ...data }, init)
}

export function fail(status, error) {
  return NextResponse.json({ success: false, error }, { status })
}

// options.label：出錯時印在伺服器 log 的前綴，方便找是哪個 API
// options.fallback：錯誤無法辨識時給使用者看的中文訊息
// 只加上效能量測（Server-Timing），完全不改回應內容與錯誤處理。
// 給還沒轉成 withApi 的 route 先掛上，之後轉 withApi 時再拿掉即可。
export function withTiming(handler) {
    return (request, context) => runWithStats(async () => {
        const started = Date.now()
        const response = await handler(request, context)
        await attachTiming(request, response, started)
        return response
    })
}

// 效能量測（#31）：回傳這個請求打了幾次資料庫、花多久
// 正式環境只有站內管理員帶 ?debug=1 才看得到
async function timingAllowed(request) {
    if (!shouldReportTiming(request)) return false
    if (process.env.NODE_ENV !== 'production') return true
    try {
        const userId = await getSessionUserId()
        return userId ? await isSiteAdmin(userId, { fresh: true }) : false
    } catch { return false }
}

async function attachTiming(request, response, started) {
    try {
        if (response instanceof Response && await timingAllowed(request)) {
            response.headers.set('Server-Timing', serverTimingValue(getStats(), Date.now() - started))
        }
    } catch { /* 標頭不可寫（例如已是不可變的 Response）就略過，不影響回應 */ }
}

// request.json() 解析失敗（body 不是 JSON、或是空的）一律回 400，不要被當成 500 或被轉成「登入已失效」。
// route 照舊呼叫 request.json()，不用改；自己有 .catch() 的 route 也不受影響。
function guardJson(request) {
    if (!request || typeof request.json !== 'function') return request
    return new Proxy(request, {
        get(target, key) {
            if (key === 'json') {
                return async () => {
                    try {
                        return await target.json()
                    } catch (e) {
                        if (e instanceof SyntaxError || e?.name === 'SyntaxError') throw new ApiError(400, '請求內容格式不正確')
                        throw e
                    }
                }
            }
            const v = Reflect.get(target, key, target)
            return typeof v === 'function' ? v.bind(target) : v
        },
    })
}

function logLabel(request, label) {
    if (label) return label
    try { return new URL(request.url).pathname } catch { return 'api' }
}

export function withApi(handler, { label, fallback } = {}) {
    return (request, context) => runWithStats(async () => {
        const started = Date.now()
        let response
        try {
            const result = await handler(guardJson(request), context)
            if (result instanceof Response) {
                response = result
            } else if (result === null || result === undefined) {
                response = ok({})
            } else if (typeof result !== 'object' || Array.isArray(result)) {
                // 展開陣列／字串／數字會得到 { 0: …, 1: … } 這種壞掉的回應；直接擋下，讓開發時就發現
                throw new Error('withApi handler must return a plain object (wrap lists as { items }), got ' + (Array.isArray(result) ? 'array' : typeof result))
            } else {
                response = ok(result)
            }
        } catch (err) {
            if (err instanceof ApiError) {
                response = fail(err.status, err.message)
            } else {
                console.error(`[${logLabel(request, label)}]`, err) // 沒有 label 也記 log，用請求路徑當前綴
                response = fail(500, friendlyError(err, fallback))
            }
        }
        await attachTiming(request, response, started)
        return response
    })
}

/**
 * 給還沒轉成 withApi 的 route 在 catch 裡用：ApiError 照它的狀態碼與訊息回應，其他錯誤走 friendlyError（500）。
 * 領域函式（lib／shared）失敗時丟 ApiError，route 只要在最外層的 catch 呼叫這個就好。
 */
export function errorToResponse(err, fallback = '伺服器發生錯誤') {
  if (err instanceof ApiError) return fail(err.status, err.message)
  return fail(500, friendlyError(err, fallback))
}
