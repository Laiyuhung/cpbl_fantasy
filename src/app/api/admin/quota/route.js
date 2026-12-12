import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { adjustQuota, getQuotaBalance, isUuid, listQuotaManagers, parseAdjustment, MAX_QUOTA_ADJUST } from '@/lib/server/leagueQuota'
import { friendlyError } from '@/lib/shared/apiError'

// 後台「額度管理」：查看與手動調整每位玩家的「建立聯盟額度」（帳本 league_quota_ledger，reason = 'admin_adjust'）。只有網站管理員能用。
//   GET  ?q=關鍵字&limit=50        → 玩家清單與餘額。沒有關鍵字時只列出有額度紀錄的玩家（全站有上千位，不整張列出）
//   POST { manager_id, delta, note } → 補發（正數）或扣回（負數）；一次最多 ±50 點，扣回不能讓餘額變成負數
const fail = (error, status = 400) => NextResponse.json({ success: false, error }, { status })

export async function GET(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const { searchParams } = new URL(request.url)
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '50', 10) || 50, 1), 100)
    const { managers, error } = await listQuotaManagers({ q: searchParams.get('q') || '', limit })
    if (error) return fail(`讀取失敗：${friendlyError(error, undefined, true)}`, 500)
    return NextResponse.json({ success: true, managers, max_adjust: MAX_QUOTA_ADJUST })
  } catch (e) {
    console.error('[admin/quota] GET', e)
    return fail(friendlyError(e, '讀取失敗', true), 500)
  }
}

export async function POST(request) {
  const { errorResponse, userId } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const body = await request.json().catch(() => ({}))
    if (!isUuid(body.manager_id)) return fail('缺少或不正確的玩家 ID')
    const parsed = parseAdjustment({ delta: body.delta, note: body.note })
    if (parsed.error) return fail(parsed.error)

    const { data: admin } = await supabaseAdmin.from('managers').select('name').eq('manager_id', userId).maybeSingle()
    const result = await adjustQuota({ managerId: body.manager_id, delta: parsed.delta, note: parsed.note, adminName: admin?.name, adminId: userId })
    if (result.error) return fail(result.error, result.status || 500)
    return NextResponse.json({ success: true, balance: result.balance, delta: parsed.delta })
  } catch (e) {
    console.error('[admin/quota] POST', e)
    return fail(friendlyError(e, '調整失敗', true), 500)
  }
}
