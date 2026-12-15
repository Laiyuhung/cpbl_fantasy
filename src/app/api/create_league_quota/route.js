import { withApi, ApiError } from '@/lib/server/handler'
import { requireSelf } from '@/lib/server/auth'
import { getCreateLeagueQuota } from '@/lib/server/domains/membership'

// 查詢目前登入玩家的「建立聯盟額度」。額度記在 league_quota_ledger 帳本裡；需要明細時加 ?history=1
export const GET = withApi(async (request) => {
  const searchParams = new URL(request.url).searchParams
  const { errorResponse, userId } = await requireSelf(searchParams.get('user_id') || searchParams.get('manager_id'))
  if (errorResponse) return errorResponse
  if (!userId) throw new ApiError(400, '缺少使用者編號')
  return getCreateLeagueQuota(userId, Boolean(searchParams.get('history')))
}, { label: 'create_league_quota', fallback: '發生未預期的錯誤' })
