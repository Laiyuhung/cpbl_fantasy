import 'server-only'
import { NextResponse } from 'next/server'
import { friendlyError, ApiError } from '@/lib/shared/apiError'
import { runWithStats, getStats, shouldReportTiming, serverTimingValue } from '@/lib/server/requestStats'
import { getSessionUserId, isSiteAdmin, isSiteAdminFresh, requireLeagueMember, requireLeagueRole, requireSiteAdmin } from '@/lib/server/auth'
import { requireCronSecret } from '@/lib/server/cronAuth'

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

// extra：回應要多帶的欄位（例如 { rowErrors }、{ blocked }），會放在 error 後面
export function fail(status, error, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status })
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

// 同一個請求的 JSON body 只解析一次：withApi 的 leagueId 取值函式（leagueIdFromBody）先讀過，handler 再讀拿到同一份。
const jsonBodies = new WeakMap()

/** 讀取 JSON body（同一個請求只解析一次）；不是 JSON 或空的 → ApiError(400, '請求內容格式不正確') */
export function readJsonBody(request) {
    let p = jsonBodies.get(request)
    if (!p) {
        p = (async () => {
            try {
                return await request.json()
            } catch (e) {
                if (e instanceof SyntaxError || e?.name === 'SyntaxError') throw new ApiError(400, '請求內容格式不正確')
                throw e
            }
        })()
        jsonBodies.set(request, p)
    }
    return p
}

// request.json() 解析失敗（body 不是 JSON、或是空的）一律回 400，不要被當成 500 或被轉成「登入已失效」。
// route 照舊呼叫 request.json()，不用改；自己有 .catch() 的 route 也不受影響。
function guardJson(request) {
    if (!request || typeof request.json !== 'function') return request
    return new Proxy(request, {
        get(target, key) {
            if (key === 'json') {
                return () => readJsonBody(target)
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

// ── 存取等級（access）──
// 在 route 檔頭就看得出「誰能用」：
//   withApi(handler, { access: 'leagueAdmin' })   // 預設 'public'（不檢查，和以前一樣）
//   access:
//     public        不檢查
//     session       要登入                           → handler 第三個參數 { userId }
//     leagueMember  聯盟成員或網站管理員             → { userId, role, isSiteAdmin }
//     leagueAdmin   聯盟的管理員／共同管理員         → { userId, role, isSiteAdmin: false }
//     leagueAdminOrSiteAdmin
//                   聯盟的管理員／共同管理員，或網站管理員（代為操作）
//                     聯盟管理員 → { userId, role, isSiteAdmin: false }；網站管理員 → { userId, role: null, isSiteAdmin: true }
//     siteAdmin     網站管理員                       → { userId, role: null, isSiteAdmin: true }
//     cron          排程密鑰（Authorization: Bearer）→ {}
//   leagueId：leagueMember／leagueAdmin／leagueAdminOrSiteAdmin 取聯盟編號的函式，預設讀 context.params.leagueId
//             聯盟編號在 query／body 時用 validate.js 的 leagueIdFromQuery()／leagueIdFromBody()（會先驗證格式）
// 不通過時回 401／403（和各 require*() 的回應相同），handler 不會被呼叫。
export const ACCESS_LEVELS = ['public', 'session', 'leagueMember', 'leagueAdmin', 'leagueAdminOrSiteAdmin', 'siteAdmin', 'cron']

// 測試用：可以換掉驗證函式
export const _auth = { getSessionUserId, isSiteAdminFresh, requireLeagueMember, requireLeagueRole, requireSiteAdmin, requireCronSecret }

async function resolveLeagueId(getLeagueId, request, context) {
    if (typeof getLeagueId === 'function') return getLeagueId(request, context)
    return (await context?.params)?.leagueId
}

async function checkAccess(access, { request, context, leagueId: getLeagueId }) {
    switch (access) {
        case 'public':
            return { auth: {} }
        case 'cron': {
            const denied = _auth.requireCronSecret(request)
            return denied ? { response: denied } : { auth: {} }
        }
        case 'session': {
            const userId = await _auth.getSessionUserId()
            return userId ? { auth: { userId } } : { response: fail(401, '請先登入') }
        }
        case 'siteAdmin': {
            const { userId, errorResponse } = await _auth.requireSiteAdmin()
            return errorResponse ? { response: errorResponse } : { auth: { userId, role: null, isSiteAdmin: true } }
        }
        case 'leagueMember':
        case 'leagueAdmin': {
            const leagueId = await resolveLeagueId(getLeagueId, request, context)
            if (!leagueId) return { response: fail(400, '缺少聯盟編號') }
            const r = access === 'leagueMember' ? await _auth.requireLeagueMember(leagueId) : await _auth.requireLeagueRole(leagueId)
            if (r.errorResponse) return { response: r.errorResponse }
            return { auth: { userId: r.userId, role: r.role ?? null, isSiteAdmin: Boolean(r.isSiteAdmin) } }
        }
        case 'leagueAdminOrSiteAdmin': {
            const leagueId = await resolveLeagueId(getLeagueId, request, context)
            if (!leagueId) return { response: fail(400, '缺少聯盟編號') }
            const r = await _auth.requireLeagueRole(leagueId)
            if (!r.errorResponse) return { auth: { userId: r.userId, role: r.role ?? null, isSiteAdmin: false } }
            // 不是聯盟管理員（或角色查詢失敗）：網站管理員也放行；網站管理員查詢失敗當成「不是」，回聯盟角色檢查原本的錯誤（401／403／500）
            const userId = await _auth.getSessionUserId()
            if (userId && await _auth.isSiteAdminFresh(userId)) return { auth: { userId, role: null, isSiteAdmin: true } }
            return { response: r.errorResponse }
        }
        default:
            throw new Error(`未知的 access：${access}（可用：${ACCESS_LEVELS.join('、')}）`)
    }
}

// options.showRaw：管理後台用，未識別的錯誤把原始訊息附在中文說明後面（friendlyError 的第三個參數）
export function withApi(handler, { label, fallback, access = 'public', leagueId, showRaw = false } = {}) {
    if (!ACCESS_LEVELS.includes(access)) throw new Error(`未知的 access：${access}（可用：${ACCESS_LEVELS.join('、')}）`)
    return (request, context) => runWithStats(async () => {
        const started = Date.now()
        let response
        try {
            const gate = await checkAccess(access, { request, context, leagueId })
            if (gate.response) {
                response = gate.response
                await attachTiming(request, response, started)
                return response
            }
            const result = await handler(guardJson(request), context, gate.auth)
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
                response = fail(err.status, err.message, err.extra)
            } else {
                console.error(`[${logLabel(request, label)}]`, err) // 沒有 label 也記 log，用請求路徑當前綴
                response = fail(500, friendlyError(err, fallback, showRaw))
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
  if (err instanceof ApiError) return fail(err.status, err.message, err.extra)
  return fail(500, friendlyError(err, fallback))
}
