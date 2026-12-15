import { withApi, fail } from '@/lib/server/handler'
import { getSessionUserId } from '@/lib/server/auth'
import { getSettingsBootstrap } from '@/lib/server/domains/leagueRead'

// 聯盟設定頁一次取回：只有聯盟管理員／共同管理員。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  const userId = await getSessionUserId()
  if (!userId) return fail(401, '尚未登入')
  const result = await getSettingsBootstrap(leagueId, userId)
  if (result.denied) return fail(403, result.denied.error, { currentUserRole: result.denied.currentUserRole, isAuthorized: false })
  return result
}, { label: 'settings-bootstrap', fallback: '伺服器發生錯誤' })
