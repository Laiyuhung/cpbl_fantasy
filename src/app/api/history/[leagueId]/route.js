import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { fetchAll, requireHistoryLeague } from '@/lib/server/history'
import { friendlyError } from '@/lib/shared/apiError'

// 單一歷史聯盟的概況：設定、成員、最終戰績、賽程、季後賽。（每週對戰、異動、選秀各有自己的 API）
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const access = await requireHistoryLeague(leagueId)
    if (access.errorResponse) return access.errorResponse

    const [settingsRes, membersRes, standingsRes, finalsRes, scheduleRes, seedsRes, bracketRes, eliminatedRes, weightsRes, txCount, pickCount] = await Promise.all([
      supabaseAdmin.from('league_settings').select('*').eq('league_id', leagueId).maybeSingle(),
      supabaseAdmin.from('league_members').select('manager_id, nickname, role, managers (name)').eq('league_id', leagueId),
      supabaseAdmin.from('v_league_standings').select('manager_id, nickname, wins, losses, ties, win_pct, rank, record_display, streak').eq('league_id', leagueId),
      supabaseAdmin.from('league_final_standings').select('manager_id, rank').eq('league_id', leagueId),
      supabaseAdmin.from('league_schedule').select('week_number, week_type, week_start, week_end, week_label').eq('league_id', leagueId).order('week_number', { ascending: true }),
      supabaseAdmin.from('league_playoff_seeds').select('manager_id, seed').eq('league_id', leagueId).order('seed', { ascending: true }),
      supabaseAdmin.from('league_playoff_bracket').select('matchup_id, round_number, bracket_type, bracket_label, manager_a_seed, manager_b_seed').eq('league_id', leagueId).order('round_number', { ascending: true }),
      supabaseAdmin.from('league_playoff_eliminated').select('manager_id, eliminated').eq('league_id', leagueId),
      supabaseAdmin.from('league_stat_category_weights').select('category_type, category_name, weight').eq('league_id', leagueId),
      supabaseAdmin.from('transactions').select('transaction_id', { count: 'exact', head: true }).eq('league_id', leagueId),
      supabaseAdmin.from('draft_picks').select('pick_id', { count: 'exact', head: true }).eq('league_id', leagueId),
    ])
    if (!settingsRes.data) return NextResponse.json({ success: false, error: '找不到這個聯盟的設定' }, { status: 404 })

    const members = (membersRes.data || []).map((m) => ({ manager_id: m.manager_id, nickname: m.nickname, role: m.role, name: m.managers?.name || '' }))
    const standings = (standingsRes.data || []).map((s) => ({ ...s, wins: Number(s.wins), losses: Number(s.losses), ties: Number(s.ties), rank: Number(s.rank) })).sort((a, b) => a.rank - b.rank)
    const finals = Object.fromEntries((finalsRes.data || []).map((f) => [f.manager_id, Number(f.rank)]))
    const { league_id: _id, ...settings } = settingsRes.data
    const championId = Object.entries(finals).find(([, r]) => r === 1)?.[0] || standings[0]?.manager_id || null

    // 季後賽對戰：把對戰圖的每一格對到實際的對戰（league_matchups，week_type = playoffs）
    const bracket = bracketRes.data || []
    let playoffMatchups = []
    if (bracket.length) {
      const ids = bracket.map((b) => b.matchup_id).filter(Boolean)
      const rows = await fetchAll(() => supabaseAdmin.from('league_matchups').select('id, week_number, manager_id_a, manager_id_b, score_a, score_b, winner_manager_id, is_tie, tiebreak_winner_id').in('id', ids).order('id'))
      playoffMatchups = rows
    }

    return NextResponse.json({
      success: true,
      league: { league_id: leagueId, season: access.season, is_test: access.isTest, name: settings.league_name, settings, weights: weightsRes.data || [] },
      members,
      standings,
      final_ranks: finals,
      champion_id: championId,
      schedule: scheduleRes.data || [],
      playoffs: { seeds: seedsRes.data || [], bracket, matchups: playoffMatchups, eliminated: eliminatedRes.data || [] },
      counts: { transactions: txCount.count || 0, picks: pickCount.count || 0 },
      me: { manager_id: access.userId, is_site_admin: access.isSiteAdmin, in_league: members.some((m) => m.manager_id === access.userId) },
    })
  } catch (err) {
    console.error('[history] 聯盟概況失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取聯盟失敗') }, { status: 500 })
  }
}
