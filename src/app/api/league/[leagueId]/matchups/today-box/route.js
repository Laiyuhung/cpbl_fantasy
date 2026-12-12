import { NextResponse } from 'next/server';
import { testDataFilters } from '@/lib/server/testData';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { loadBoxscoreRows } from '@/lib/server/boxscoreRows';
import { friendlyError } from '@/lib/shared/apiError'

// 對戰頁「官網數據」模式要的「今天」原料：不在伺服器算對戰，只回傳三份小資料，由前端和已載入的本週數據合併：
//   roster   今天各經理人先發位置（非 BN／IL／NA／SUSP）的球員（打者／投手）
//   box      今天爬官網的逐局資料（cpbl_game_boxscores）整理成 batting_stats／pitching_stats 同欄位的資料列
//   recorded 今天已登錄的成績（batting_stats／pitching_stats）——本週數據已包含這些，前端用「官網 − 已登錄」避免重複計入
//   GET /api/league/<id>/matchups/today-box            （預設台灣時間今天）
//   GET /api/league/<id>/matchups/today-box?date=YYYY-MM-DD
const taiwanToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

const BAT_COLS = 'player_id, at_bats, runs, hits, rbis, doubles, triples, home_runs, walks, ibb, hbp, strikeouts, sacrifice_bunts, sacrifice_flies, stolen_bases, caught_stealing, double_plays, errors';
const PIT_COLS = 'player_id, innings_pitched, batters_faced, pitches_thrown, hits_allowed, home_runs_allowed, walks, ibb, hbp, strikeouts, runs_allowed, earned_runs, errors, record, position, complete_game';

export async function GET(request, { params }) {
  const { leagueId } = await params;
  const { errorResponse: authError } = await requireLeagueMember(leagueId);
  if (authError) return authError;
  try {
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') ? dateParam : taiwanToday();

    const f = await testDataFilters(leagueId);
    const [rosterRes, box, batRes, pitRes] = await Promise.all([
      supabase.from('league_roster_positions').select('manager_id, player_id, position')
        .eq('league_id', leagueId).eq('game_date', date).not('position', 'in', '(BN,IL,NA,SUSP)'),
      loadBoxscoreRows(date),
      f.stats(supabase.from('batting_stats').select(BAT_COLS).eq('is_major', true).eq('game_date', date)),
      f.stats(supabase.from('pitching_stats').select(PIT_COLS).eq('is_major', true).eq('game_date', date)),
    ]);
    for (const r of [rosterRes, batRes, pitRes]) if (r.error) throw new Error(r.error.message);

    const rosterRows = rosterRes.data || [];
    const ids = [...new Set(rosterRows.map((r) => r.player_id))];
    const { data: players, error: playersError } = ids.length
      ? await supabase.from('player_list').select('player_id, name, team, batter_or_pitcher').in('player_id', ids)
      : { data: [], error: null };
    if (playersError) throw new Error(playersError.message);
    const info = new Map((players || []).map((p) => [p.player_id, p]));

    const roster = { batter: [], pitcher: [] };
    for (const r of rosterRows) {
      const p = info.get(r.player_id);
      if (!p) continue;
      (p.batter_or_pitcher === 'pitcher' ? roster.pitcher : roster.batter)
        .push({ manager_id: r.manager_id, player_id: r.player_id, player_name: p.name, player_team: p.team });
    }

    return NextResponse.json({
      success: true,
      date,
      roster,
      box: { batting: box.batting, pitching: box.pitching },
      recorded: { batting: batRes.data || [], pitching: pitRes.data || [] },
    });
  } catch (error) {
    console.error('today-box error:', error);
    return NextResponse.json({ success: false, error: friendlyError(error) || String(error) }, { status: 500 });
  }
}
