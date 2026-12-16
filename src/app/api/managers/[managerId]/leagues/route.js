import { withApi, ApiError } from '@/lib/server/handler'
import { isSiteAdmin } from '@/lib/server/auth'
import { getManagerLeagueHistory } from '@/lib/server/domains/membership'

// 某位玩家參與的聯盟與成績（聯盟首頁、後台點玩家名字時用）。規則見 membership service 的 getManagerLeagueHistory。
//   ?league_id=：目前所在的聯盟（只有它顯示名稱、隊名）；?reveal=1：後台看全部（只有網站管理員有效）
export const GET = withApi(async (request, { params }, { userId }) => {
  const { managerId } = await params
  const q = new URL(request.url).searchParams
  if (!/^[0-9a-f-]{36}$/i.test(managerId || '')) throw new ApiError(400, '玩家編號格式不正確')
  const siteAdmin = await isSiteAdmin(userId, { fresh: true }).catch(() => false)
  return getManagerLeagueHistory(managerId, { userId, isSiteAdmin: siteAdmin, currentLeague: q.get('league_id') || '', reveal: q.get('reveal') === '1' })
}, { access: 'session', label: 'managers/[managerId]/leagues' })
