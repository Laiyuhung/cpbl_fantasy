import 'server-only'
import { NextResponse } from 'next/server'
import { friendlyError } from '@/lib/shared/apiError'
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

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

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

export function withApi(handler, { label, fallback } = {}) {
    return (request, context) => runWithStats(async () => {
        const started = Date.now()
        let response
        try {
            const result = await handler(request, context)
            response = result instanceof Response ? result : ok(result)
        } catch (err) {
            if (err instanceof ApiError) {
                response = fail(err.status, err.message)
            } else {
                if (label) console.error(`[${label}]`, err)
                response = fail(500, friendlyError(err, fallback))
            }
        }
        await attachTiming(request, response, started)
        return response
    })
}
