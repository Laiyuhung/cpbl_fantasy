import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getLeagueStatusOnly } from '@/lib/server/domains/leagueRead'

// GET：只回聯盟目前狀態（{ success, status }）。總攬頁在選秀前 30 分鐘內每 30 秒（歸零前後每 5 秒）輪詢這支，不讀整個總覽（#502）。
// 權限與 /api/league/[id] 相同：成員、網站管理員、公開聯盟、被邀請的人可讀。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueReadable(leagueId, { allowInvited: true })
  if (errorResponse) return errorResponse
  return NextResponse.json(await getLeagueStatusOnly(leagueId), {
    headers: { 'Cache-Control': 'no-store' },
  })
}, { label: 'league status GET', fallback: '伺服器發生錯誤' })
