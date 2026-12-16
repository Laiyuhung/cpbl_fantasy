import { withApi } from '@/lib/server/handler'
import { setTestFlag } from '@/lib/server/domains/adminLeague'

// 後台：把某個聯盟標成／取消「測試聯盟」（只有網站管理員）。
//   POST { is_test: boolean }
//   測試聯盟：不計入球員持有率、不出現在公開聯盟列表、不能公開加入；模擬賽季的假資料只有測試聯盟與網站管理員看得到。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  return setTestFlag(leagueId, await request.json().catch(() => ({})))
}, { access: 'siteAdmin', label: 'admin test-flag' })
