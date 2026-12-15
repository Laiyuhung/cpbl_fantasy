import { withApi } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getPlayoffMatchups } from '@/lib/server/domains/standings'

// 總覽頁的季後賽對戰圖用：依對戰 id 取回對戰比分。限定在這個聯盟內（公開聯盟的訪客也看得到這張圖）。
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueReadable(leagueId)
  if (errorResponse) return errorResponse
  return getPlayoffMatchups(leagueId, new URL(request.url).searchParams.get('ids'))
}, { label: 'league/playoff-matchups' })
