import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { fetchAll, requireHistoryLeague } from '@/lib/server/history'
import { loadPlayers } from '@/lib/server/historyPlayers'
import { friendlyError } from '@/lib/shared/apiError'

// 歷史聯盟的選秀結果：每一順位選了誰（含自動選秀標記）。
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const access = await requireHistoryLeague(leagueId)
    if (access.errorResponse) return access.errorResponse

    const [picks, { data: members }, { data: settings }] = await Promise.all([
      fetchAll(() => supabaseAdmin.from('draft_picks').select('pick_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked').eq('league_id', leagueId).order('pick_number', { ascending: true }).order('pick_id', { ascending: true })),
      supabaseAdmin.from('league_members').select('manager_id, nickname').eq('league_id', leagueId),
      supabaseAdmin.from('league_settings').select('draft_type, live_draft_time, live_draft_pick_time').eq('league_id', leagueId).maybeSingle(),
    ])
    const nick = new Map((members || []).map((m) => [m.manager_id, m.nickname]))
    const players = await loadPlayers(picks.map((p) => p.player_id))
    return NextResponse.json({
      success: true,
      draft: settings || null,
      picks: picks.map((p) => ({
        round: p.round_number, pick: p.pick_number, picked_at: p.picked_at, auto: !!p.is_auto_picked,
        manager: { manager_id: p.manager_id, nickname: nick.get(p.manager_id) || '（已離開）' },
        player: players.get(p.player_id) || { id: p.player_id, name: '（未知球員）', team: null },
      })),
    })
  } catch (err) {
    console.error('[history] 選秀失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取選秀結果失敗') }, { status: 500 })
  }
}
