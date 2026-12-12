import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireLeagueMember } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 聯盟設定頁用：所有選秀順位（含已選出的球員）與球員可守位置。只有該聯盟成員能看。
export async function GET(_request, { params }) {
  const { leagueId } = await params
  const { errorResponse } = await requireLeagueMember(leagueId)
  if (errorResponse) return errorResponse

  const { data: picks, error } = await supabaseAdmin
    .from('draft_picks')
    .select('pick_number, round_number, manager_id, player_id, picked_at, player:player_list (player_id, name, team, batter_or_pitcher, identity, original_name)')
    .eq('league_id', leagueId)
    .order('pick_number', { ascending: true })
  if (error) return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })

  const pickedIds = [...new Set((picks || []).map((p) => p.player_id).filter(Boolean))]
  const positions = {}
  if (pickedIds.length > 0) {
    const [{ data: bat }, { data: pit }] = await Promise.all([
      supabaseAdmin.from('v_batter_positions').select('player_id, position_list').in('player_id', pickedIds),
      supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').in('player_id', pickedIds),
    ])
    ;(bat || []).forEach((p) => { positions[p.player_id] = p.position_list })
    ;(pit || []).forEach((p) => { positions[p.player_id] = p.position_list })
  }
  return NextResponse.json({ success: true, picks: picks || [], positions })
}
