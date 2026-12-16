import { NextResponse } from 'next/server'
import { withApi, ApiError } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getLeagueOverview, deleteLeague } from '@/lib/server/domains/leagueRead'

// GET：聯盟總覽。成員、網站管理員、公開聯盟、被邀請的人（或帶有效邀請碼 ?code=）才能讀（#69）
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const inviteCode = new URL(request.url).searchParams.get('code') || ''
  const { errorResponse } = await requireLeagueReadable(leagueId, { allowInvited: true, inviteCode })
  if (errorResponse) return errorResponse
  return NextResponse.json(await getLeagueOverview(leagueId), {
    headers: { 'Cache-Control': 'private, max-age=0, must-revalidate' },
  })
}, { label: 'league GET', fallback: '伺服器發生錯誤' })

// DELETE：刪除整個聯盟。access 擋掉非管理員；共同管理員也不行，只有主委（訊息與原本的權限檢查相同）
export const DELETE = withApi(async (_request, { params }, { role }) => {
  if (role !== 'Commissioner') throw new ApiError(403, '只有聯盟的管理員或共同管理員可以執行這個操作')
  return deleteLeague((await params).leagueId)
}, { access: 'leagueAdmin', label: 'league DELETE', fallback: '伺服器發生錯誤' })
