import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import { getQuotaBalance, getQuotaHistory, isUuid, QUOTA_REASON_LABEL } from '@/lib/server/leagueQuota'
import { friendlyError } from '@/lib/shared/apiError'

// 後台「額度管理」：某位玩家的額度增減明細（新到舊）。GET ?manager_id=…&limit=50
export async function GET(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const { searchParams } = new URL(request.url)
    const managerId = searchParams.get('manager_id')
    if (!isUuid(managerId)) return NextResponse.json({ success: false, error: '缺少或不正確的玩家 ID' }, { status: 400 })
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '50', 10) || 50, 1), 200)
    const [{ history, error }, bal] = await Promise.all([getQuotaHistory(managerId, limit), getQuotaBalance(managerId)])
    if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
    return NextResponse.json({ success: true, balance: bal.balance ?? 0, history: history.map((h) => ({ ...h, reason_label: QUOTA_REASON_LABEL[h.reason] || h.reason })) })
  } catch (e) {
    console.error('[admin/quota/history] GET', e)
    return NextResponse.json({ success: false, error: friendlyError(e, '讀取失敗', true) }, { status: 500 })
  }
}
