import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireLeagueMember } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 編輯聯盟設定頁用：選秀是否已開始、第 1 輪的選秀順序（含暱稱）。只有該聯盟成員能看。
export async function GET(_request, { params }) {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueMember(leagueId)
  if (errorResponse) return errorResponse

  const [{ data: used }, { data: firstRound, error }] = await Promise.all([
    supabaseAdmin.from('draft_picks').select('pick_number').eq('league_id', leagueId).not('player_id', 'is', null).limit(1),
    supabaseAdmin.from('draft_picks').select('pick_number, manager_id').eq('league_id', leagueId).eq('round_number', 1).order('pick_number', { ascending: true }),
  ])
  if (error) return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })

  const managerIds = [...new Set((firstRound || []).map((p) => p.manager_id))]
  const { data: members } = managerIds.length
    ? await supabaseAdmin.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).in('manager_id', managerIds)
    : { data: [] }
  const nick = Object.fromEntries((members || []).map((m) => [m.manager_id, m.nickname]))

  return NextResponse.json({
    success: true,
    hasDraftStarted: Boolean(used && used.length > 0),
    draftOrder: (firstRound || []).map((p) => ({ pick_number: p.pick_number, manager_id: p.manager_id, nickname: nick[p.manager_id] || '未知玩家' })),
  })
}
