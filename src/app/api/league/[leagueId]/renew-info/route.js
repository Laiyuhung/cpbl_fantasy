import { withApi } from '@/lib/server/handler'
import { getRenewInfo } from '@/lib/server/domains/membership'

// 續開聯盟的來源資料（管理員／共同管理員／網站管理員）。
//   GET                 → { can_renew, reason, renewed_to }：聯盟頁決定要不要顯示「續開」按鈕
//   GET ?full=1         → 另外附上 settings、categoryWeights、members：續開表單預填用（不能續開時回錯誤）
// isSiteAdmin 只有「不是聯盟管理員、以網站管理員身分通過」時才是 true（和以前的 role === 'site-admin' 相同）
export const GET = withApi(async (request, { params }, { isSiteAdmin }) => {
  const { leagueId } = await params
  return getRenewInfo(leagueId, { isSiteAdmin, full: new URL(request.url).searchParams.get('full') === '1' })
}, { access: 'leagueAdminOrSiteAdmin', label: 'renew-info', fallback: '讀取續開資料失敗' })
