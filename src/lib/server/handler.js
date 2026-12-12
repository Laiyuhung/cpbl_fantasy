import 'server-only'
import { NextResponse } from 'next/server'
import { friendlyError } from '@/lib/shared/apiError'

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
export function withApi(handler, { label, fallback } = {}) {
  return async (request, context) => {
    try {
      const result = await handler(request, context)
      if (result instanceof Response) return result
      return ok(result)
    } catch (err) {
      if (err instanceof ApiError) return fail(err.status, err.message)
      if (label) console.error(`[${label}]`, err)
      return fail(500, friendlyError(err, fallback))
    }
  }
}
