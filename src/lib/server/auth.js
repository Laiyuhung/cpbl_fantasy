import 'server-only'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { USER_COOKIE, SESSION_COOKIE, verifySession } from '@/lib/shared/session'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { isValidInviteCode } from '@/lib/server/inviteCode'
import { isTestLeague } from '@/lib/server/testLeagues'
import { ApiError } from '@/lib/shared/apiError'

/**
 * 授權查詢本身失敗（資料庫逾時、暫時失敗）：回 500，不是 403。
 * 「查無此人」才是 403；把基礎設施失敗說成「你不是成員」會讓真正的成員以為自己被踢出聯盟（#212）。
 */
function permissionCheckFailed() {
  return NextResponse.json({ success: false, error: '權限檢查失敗，請稍後再試' }, { status: 500 })
}

/**
 * 取得「現在登入的是誰」。所有 API 都應該用這個函式，不要自己讀 cookie，
 * 也不要相信請求內容（body / query）裡自稱的 manager_id。
 * 會驗證 session 簽章，簽章不符或未登入時回傳 null。
 */
export async function getSessionUserId() {
  const cookieStore = await cookies()
  const userId = cookieStore.get(USER_COOKIE)?.value
  if (!userId) return null

  const valid = await verifySession(userId, cookieStore.get(SESSION_COOKIE)?.value)
  return valid ? userId : null
}

/**
 * 給「請求裡帶了操作者 ID」的 API 使用：必須已登入，且請求自稱的 ID（若有）要等於登入者。
 * 回傳 { userId }，或 { errorResponse }（401 未登入 / 403 冒用他人身分）。
 *
 *   const { userId, errorResponse } = await requireSelf(body.manager_id)
 *   if (errorResponse) return errorResponse
 *
 * 請求沒帶 id 也可以（前端不必再傳自己的 id）：之後一律用回傳的 userId，例如
 *   let { manager_id } = body
 *   const { userId: selfId, errorResponse } = await requireSelf(manager_id)
 *   if (errorResponse) return errorResponse
 *   manager_id = selfId
 */
export async function requireSelf(claimedId) {
  const userId = await getSessionUserId()
  if (!userId) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }),
    }
  }
  if (claimedId !== undefined && claimedId !== null && claimedId !== '' && String(claimedId) !== userId) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '無權以其他使用者的身分操作' }, { status: 403 }),
    }
  }
  return { userId }
}

/**
 * requireSelf 的「丟錯誤」版，給已用 withApi 宣告 access（已確認登入、成員）的 route 或領域用：
 * 請求自稱的 id（若有）必須等於登入者，否則丟 ApiError(403)（訊息與 requireSelf 相同）。回傳登入者的 userId。
 */
export function assertSelf(userId, claimedId) {
  if (claimedId !== undefined && claimedId !== null && claimedId !== '' && String(claimedId) !== userId) {
    throw new ApiError(403, '無權以其他使用者的身分操作')
  }
  return userId
}

/**
 * 寫入類 API 用：登入者必須是 claimedId 本人（防冒名），而且是這個聯盟的成員（或網站管理員）。
 * 只做 requireSelf 的話，任何登入的人都能帶著自己的 id 對別人的聯盟寫入（#65）。
 * 回傳 { userId, role, isSiteAdmin } 或 { errorResponse }；之後一律用回傳的 userId，不要用 body 裡的 id。
 */
export async function requireSelfInLeague(claimedId, leagueId) {
  const self = await requireSelf(claimedId)
  if (self.errorResponse) return self
  if (!leagueId) {
    return { errorResponse: NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 }) }
  }
  return requireLeagueMember(leagueId)
}

/**
 * 讀取聯盟私有資料的 GET 用（#69）：要先登入，而且符合其中一項才放行——
 *   · 這個聯盟的成員、或網站管理員
 *   · 聯盟設為「公開」（make_league_publicly_viewable = 'Yes'）且不是測試聯盟
 *   · allowInvited: true 時，被邀請（待處理）的人、或帶著今天有效邀請碼（inviteCode）的人也可以（邀請頁、加入頁要先看到聯盟資訊）
 * 回傳 { userId, role, isSiteAdmin } 或 { errorResponse }。
 */
export async function requireLeagueReadable(leagueId, opts = {}) {
  const base = await requireLeagueMember(leagueId)
  if (!base.errorResponse) return base
  if (base.errorResponse.status !== 403) return base // 沒登入（401）、資料庫失敗（500）等其他錯誤照原樣
  return checkLeagueReadable(await getSessionUserId(), leagueId, base, opts)
}

/**
 * requireLeagueReadable 的後半：已確認「不是成員」（base 是 403），再看邀請、邀請碼與公開設定。
 * 查詢失敗要回 500（說實話），不能退回 403 讓人以為自己被擋在聯盟外（#212）。
 */
export async function checkLeagueReadable(userId, leagueId, base, { allowInvited = false, inviteCode = '' } = {}) {
  const [{ data: settings, error: settingsError }, invited] = await Promise.all([
    supabaseAdmin.from('league_settings').select('make_league_publicly_viewable').eq('league_id', leagueId).maybeSingle(),
    allowInvited
      ? supabaseAdmin.from('league_invites').select('manager_id').eq('league_id', leagueId).eq('manager_id', userId).eq('status', 'pending').limit(1)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (settingsError || invited.error) {
    console.error('requireLeagueReadable 查詢失敗:', settingsError || invited.error)
    return { errorResponse: permissionCheckFailed() }
  }
  if (invited.data?.length) return { userId, role: null, isSiteAdmin: false }
  if (allowInvited && inviteCode) {
    if (isValidInviteCode(leagueId, String(inviteCode).trim())) return { userId, role: null, isSiteAdmin: false }
  }
  if (settings?.make_league_publicly_viewable === 'Yes') {
    if (!(await isTestLeague(leagueId))) return { userId, role: null, isSiteAdmin: false }
  }
  return base
}

export const LEAGUE_ADMIN_ROLES = ['Commissioner', 'Co-Commissioner']

/**
 * 給「聯盟管理」類 API 使用：登入者必須是該聯盟成員，且角色在 allowedRoles 之內。
 * 回傳 { userId, role }，或 { errorResponse }（401 未登入 / 403 權限不足）。
 */
export async function requireLeagueRole(leagueId, allowedRoles = LEAGUE_ADMIN_ROLES) {
  const userId = await getSessionUserId()
  if (!userId) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }),
    }
  }
  return checkLeagueRole(userId, leagueId, allowedRoles)
}

/** requireLeagueRole 的查詢部分（已知 userId）。查詢失敗回 500，查無此人或角色不符才回 403。 */
export async function checkLeagueRole(userId, leagueId, allowedRoles = LEAGUE_ADMIN_ROLES) {
  const { data: member, error } = await supabaseAdmin
    .from('league_members')
    .select('role')
    .eq('league_id', leagueId)
    .eq('manager_id', userId)
    .maybeSingle()
  if (error) {
    console.error('requireLeagueRole 查詢失敗:', error)
    return { errorResponse: permissionCheckFailed() }
  }

  if (!member || !allowedRoles.includes(member.role)) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '只有聯盟的管理員或共同管理員可以執行這個操作' }, { status: 403 }),
    }
  }
  return { userId, role: member.role }
}

/**
 * checkLeagueMember 的「丟錯誤」版（給領域的 service 用，它不回傳 HTTP 物件）：
 * 是成員（或網站管理員）就回 { userId, role, isSiteAdmin }；否則丟 ApiError（403 不是成員／500 權限檢查失敗），訊息與 requireLeagueMember 相同。
 */
export async function assertLeagueMember(userId, leagueId, opts) {
  const r = await checkLeagueMember(userId, leagueId, opts)
  if (r.errorResponse) {
    const body = await r.errorResponse.json().catch(() => ({}))
    throw new ApiError(r.errorResponse.status, body?.error || '權限檢查失敗，請稍後再試')
  }
  return r
}

export const LEAGUE_MEMBER_ROLES = ['Commissioner', 'Co-Commissioner', 'member']

/**
 * 給「聯盟內部資料」類 API 使用：必須已登入，且是該聯盟的任何一位成員，或是網站管理員
 * （聯盟頁面本來就允許網站管理員檢視所有聯盟，見 league/[leagueId]/layout.js）。
 * 回傳 { userId, role, isSiteAdmin }（成員的 isSiteAdmin 要傳 { withAdminFlag: true } 才會查），或 { errorResponse }（401 未登入 / 403 不是成員）。
 */
export async function requireLeagueMember(leagueId, { withAdminFlag = false } = {}) {
  const userId = await getSessionUserId()
  if (!userId) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }),
    }
  }
  return checkLeagueMember(userId, leagueId, { withAdminFlag })
}

/**
 * requireLeagueMember 的查詢部分（已知 userId）。
 * 成員查詢失敗、或「不是成員」時查管理員身分失敗 → 500；只有查詢成功且查無此人才回 403（#212）。
 */
export async function checkLeagueMember(userId, leagueId, { withAdminFlag = false } = {}) {
  const { data: member, error } = await supabaseAdmin
    .from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', userId).maybeSingle()
  if (error) {
    console.error('requireLeagueMember 查詢失敗:', error)
    return { errorResponse: permissionCheckFailed() }
  }

  // 是成員就不需要再查管理員身分（省一次查詢）；只有「不是成員」才要確認是不是網站管理員。
  // 回傳的 isSiteAdmin 只有在 withAdminFlag: true 時才保證正確（邀請等需要知道成員是否同時是管理員的 API 才傳）。
  if (member && !withAdminFlag) {
    return { userId, role: member.role || null, isSiteAdmin: false }
  }
  let siteAdmin = false
  try {
    siteAdmin = await isSiteAdmin(userId, { fresh: true }) // 授權用：不吃快取
  } catch (e) {
    // 是成員時，管理員身分查不到不影響放行；不是成員時查不到就無法判斷，要回 500 而不是 403
    if (!member) {
      console.error('requireLeagueMember 管理員查詢失敗:', e)
      return { errorResponse: permissionCheckFailed() }
    }
  }
  if (!member && !siteAdmin) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '你不是這個聯盟的成員' }, { status: 403 }),
    }
  }
  return { userId, role: member?.role || null, isSiteAdmin: siteAdmin }
}

export const requireLeagueAccess = requireLeagueMember

/**
 * 給「網站後台」API 使用：必須已登入，且登入者在 admin 資料表裡。
 * 回傳 { userId }，或 { errorResponse }（401 未登入 / 403 不是網站管理員）。
 */
// 站內管理員判斷的唯一入口（查 admin 資料表）。
// 記憶體快取 30 秒：同一個執行個體內連續呼叫不必重查，只給「畫面顯示用」的呼叫（導覽列、首頁的管理員標記…）使用。
// 「授權用」的呼叫（決定能不能做某件事）一律傳 { fresh: true }：每次都查資料庫，撤銷管理員立刻生效。
// 資料庫查詢失敗時丟出錯誤（不快取），呼叫端自行決定要回 500 或當成非管理員。
const ADMIN_CACHE_MS = 30_000
const adminCache = new Map()
export async function isSiteAdmin(userId, { fresh = false } = {}) {
  if (!userId) return false
  const hit = fresh ? null : adminCache.get(userId)
  if (hit && Date.now() - hit.t < ADMIN_CACHE_MS) return hit.v
  const { data, error } = await supabaseAdmin.from('admin').select('manager_id').eq('manager_id', userId).maybeSingle()
  if (error) throw error
  const v = Boolean(data)
  adminCache.set(userId, { v, t: Date.now() })
  if (adminCache.size > 500) adminCache.clear()
  return v
}

// 測試用：清掉管理員快取
export function _clearAdminCache() { adminCache.clear() }

export async function requireSiteAdmin() {
  const userId = await getSessionUserId()
  if (!userId) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }),
    }
  }
  let admin
  try {
    admin = await isSiteAdmin(userId, { fresh: true })
  } catch {
    return { errorResponse: permissionCheckFailed() }
  }
  if (!admin) {
    return {
      errorResponse: NextResponse.json({ success: false, error: '沒有權限執行這個操作' }, { status: 403 }),
    }
  }
  return { userId }
}

/** 授權用的網站管理員判斷：每次都查資料庫（fresh），查詢失敗當成「不是管理員」。不需要 401／403 回應物件的地方用（需要的用 requireSiteAdmin）。 */
export async function isSiteAdminFresh(userId) {
  if (!userId) return false
  try { return await isSiteAdmin(userId, { fresh: true }) } catch (e) { console.error('Admin check error:', e); return false }
}

/**
 * 「聯盟管理」類 API 也開放給網站管理員代為操作：該聯盟的管理員／共同管理員，或網站管理員。
 * 回傳 { userId, role }（網站管理員的 role 是 'site-admin'）或 { errorResponse }。
 */
export async function requireLeagueAdminOrSite(leagueId) {
  const auth = await requireLeagueRole(leagueId, LEAGUE_ADMIN_ROLES)
  if (!auth.errorResponse) return auth
  const userId = await getSessionUserId()
  if (userId && await isSiteAdminFresh(userId)) return { userId, role: 'site-admin' }
  return auth
}

/** 伺服器端呼叫站內其他 API 時，把登入 cookie 一併轉送過去 */
export async function forwardAuthHeaders() {
  const cookieStore = await cookies()
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ')
  return cookieHeader ? { cookie: cookieHeader } : {}
}
