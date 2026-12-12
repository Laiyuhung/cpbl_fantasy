import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { friendlyError } from '@/lib/shared/apiError'

// /roster 頁首「本週對戰」用：登入者在「某一天所屬那一週」的對戰（只有自己這一場，比整頁對戰資料輕很多）。
//   GET /api/league/<id>/matchups/mine?date=YYYY-MM-DD   （date 預設台灣時間今天）
//   回傳 { week:{ week_number, week_start, week_end }|null, matchup:null | { id, score_a, score_b, manager1_id, manager2_id, manager1, manager2, manager1_stats, manager2_stats }, settings }
//   · 沒有這一週、或這一週自己沒有對戰（輪空以外）→ matchup 為 null，前端顯示「無比賽」
//   · manager_stats 是 v_weekly_manager_stats 的原始欄位（b_xxx／p_xxx），「官網數據」模式在前端用它加上今天的差額後重算比分
const taiwanToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

export async function GET(request, { params }) {
  const { leagueId } = await params;
  const { errorResponse, userId } = await requireLeagueMember(leagueId);
  if (errorResponse) return errorResponse;
  try {
    const dateParam = new URL(request.url).searchParams.get('date');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') ? dateParam : taiwanToday();

    const { data: week } = await supabase
      .from('league_schedule')
      .select('week_number, week_start, week_end, week_type')
      .eq('league_id', leagueId)
      .lte('week_start', date)
      .gte('week_end', date)
      .limit(1)
      .maybeSingle();
    if (!week) return NextResponse.json({ success: true, week: null, matchup: null, settings: null });

    const [matchupRes, settingsRes] = await Promise.all([
      supabase.from('league_matchups').select('id, manager_id_a, manager_id_b, score_a, score_b')
        .eq('league_id', leagueId).eq('week_number', week.week_number)
        .or(`manager_id_a.eq.${userId},manager_id_b.eq.${userId}`).limit(1).maybeSingle(),
      supabase.from('league_settings')
        .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
        .eq('league_id', leagueId).single(),
    ]);
    if (matchupRes.error) throw new Error(matchupRes.error.message);
    const m = matchupRes.data;
    if (!m || !m.manager_id_b) return NextResponse.json({ success: true, week, matchup: null, settings: null });

    let category_weights = { batter: {}, pitcher: {} };
    if (settingsRes.data?.scoring_type === 'Head-to-Head Fantasy Points') {
      const { data: weights } = await supabase.from('league_stat_category_weights')
        .select('category_type, category_name, weight').eq('league_id', leagueId);
      (weights || []).forEach((w) => { if (category_weights[w.category_type]) category_weights[w.category_type][w.category_name] = w.weight; });
    }

    const [statsRes, membersRes] = await Promise.all([
      supabase.from('v_weekly_manager_stats').select('*')
        .eq('league_id', leagueId).eq('week_number', week.week_number)
        .in('manager_id', [m.manager_id_a, m.manager_id_b]),
      supabase.from('league_members').select('manager_id, nickname')
        .eq('league_id', leagueId).in('manager_id', [m.manager_id_a, m.manager_id_b]),
    ]);
    const stats = Object.fromEntries((statsRes.data || []).map((r) => [r.manager_id, r]));
    const nick = Object.fromEntries((membersRes.data || []).map((r) => [r.manager_id, r.nickname]));
    const empty = {};

    return NextResponse.json({
      success: true,
      week,
      matchup: {
        id: m.id, score_a: m.score_a, score_b: m.score_b,
        manager1_id: m.manager_id_a, manager2_id: m.manager_id_b,
        manager1: { nickname: nick[m.manager_id_a] || '—' }, manager2: { nickname: nick[m.manager_id_b] || '—' },
        manager1_stats: stats[m.manager_id_a] || empty, manager2_stats: stats[m.manager_id_b] || empty,
      },
      settings: {
        scoring_type: settingsRes.data?.scoring_type,
        batter_categories: settingsRes.data?.batter_stat_categories || [],
        pitcher_categories: settingsRes.data?.pitcher_stat_categories || [],
        category_weights,
      },
    });
  } catch (error) {
    console.error('matchups/mine error:', error);
    return NextResponse.json({ success: false, error: friendlyError(error) || String(error) }, { status: 500 });
  }
}
