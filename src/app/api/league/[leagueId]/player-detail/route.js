import { NextResponse } from 'next/server'
import { withApi, ApiError } from '@/lib/server/handler'
import { requireLeagueReadable } from '@/lib/server/auth'
import { getPlayerDetail } from '@/lib/server/domains/player'

// 球員詳細視窗要的資料，一次回傳（設定的數據項目、各區間數據與名次、近期比賽、持有區間）。
// 能讀這個聯盟的人（成員、管理員、公開聯盟）才能用。回應的 success 跟著「數據」那一塊（其他部分失敗只是空著），
// 所以不用 withApi 的 { success: true } 包裝，直接回傳。
export const GET = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { searchParams } = new URL(request.url)
  const playerId = searchParams.get('player_id')
  if (!leagueId || !playerId || playerId === 'undefined' || playerId === 'null') throw new ApiError(400, '缺少聯盟或球員')

  const { errorResponse } = await requireLeagueReadable(leagueId)
  if (errorResponse) return errorResponse

  const body = await getPlayerDetail(leagueId, { playerId, type: searchParams.get('type'), team: searchParams.get('team') })
  return NextResponse.json(body, { headers: { 'Cache-Control': 'private, max-age=30, stale-while-revalidate=60' } })
}, { label: 'player-detail', fallback: '發生未預期的錯誤' })
