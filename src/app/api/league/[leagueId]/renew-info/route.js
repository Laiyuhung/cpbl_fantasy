import { NextResponse } from 'next/server'
import { requireLeagueAdminOrSite, checkRenewable, loadRenewSource } from '@/lib/server/leagueRenew'
import { friendlyError } from '@/lib/shared/apiError'
import { fail } from '@/lib/server/handler'

// 續開聯盟的來源資料（管理員／共同管理員／網站管理員）。
//   GET                 → { can_renew, reason, renewed_to }：聯盟頁決定要不要顯示「續開」按鈕
//   GET ?full=1         → 另外附上 settings、categoryWeights、members：續開表單預填用（不能續開時回錯誤）
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const auth = await requireLeagueAdminOrSite(leagueId)
    if (auth.errorResponse) return auth.errorResponse

    const check = await checkRenewable(leagueId, { isSiteAdmin: auth.role === 'site-admin' })
    const full = new URL(request.url).searchParams.get('full') === '1'
    if (!check.ok) {
      if (full) return fail(check.status, check.error, { reason: check.reason, renewed_to: check.renewed_to || null })
      return NextResponse.json({ success: true, can_renew: false, reason: check.reason, renewed_to: check.renewed_to || null })
    }
    if (!full) return NextResponse.json({ success: true, can_renew: true })

    const source = await loadRenewSource(leagueId)
    if (source.error) return fail(500, source.error)
    return NextResponse.json({ success: true, can_renew: true, ...source })
  } catch (err) {
    console.error('[renew-info] 失敗：', err)
    return fail(500, friendlyError(err, '讀取續開資料失敗'))
  }
}
