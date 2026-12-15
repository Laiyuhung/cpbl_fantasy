import { withApi } from '@/lib/server/handler'
import { requireLeagueAdminOrSite } from '@/lib/server/auth'
import { getRenewInfo } from '@/lib/server/domains/membership'

// 續開聯盟的來源資料（管理員／共同管理員／網站管理員）。
//   GET                 → { can_renew, reason, renewed_to }：聯盟頁決定要不要顯示「續開」按鈕
//   GET ?full=1         → 另外附上 settings、categoryWeights、members：續開表單預填用（不能續開時回錯誤）
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const auth = await requireLeagueAdminOrSite(leagueId)
  if (auth.errorResponse) return auth.errorResponse
  return getRenewInfo(leagueId, { isSiteAdmin: auth.role === 'site-admin', full: new URL(request.url).searchParams.get('full') === '1' })
}, { label: 'renew-info', fallback: '讀取續開資料失敗' })
