import { NextResponse } from 'next/server';
import { testDataFilters } from '@/lib/server/testData';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { requireLeagueMember } from '@/lib/server/auth';
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage';
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams';
import { getTaiwanDateString } from '@/lib/shared/taiwanDate';
import { getPositionMap } from '@/lib/server/playerPositions';

// 單一球員加入／Waiver／Drop 前檢查要用的基本資料：身分（洋將）、真實狀態（一軍／二軍…）、守位、球隊，
// 以及球員視窗標頭要顯示的「今日賽事」（game_info）和持有率（roster_percentage）。
// 聯盟首頁等地方手上的球員物件不一定有這些欄位，所以加入前向這裡補齊。
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params;
    const { errorResponse } = await requireLeagueMember(leagueId);
    if (errorResponse) return errorResponse;

    const playerId = new URL(request.url).searchParams.get('player_id');
    if (!playerId) return NextResponse.json({ success: false, error: '缺少球員' }, { status: 400 });

    // 守位用共用的 getPositionMap（二刀流以投手為準）。查詢出錯要回 500（不回傳缺守位的資料給加人檢查用），
    // 但「找不到球員」（含格式不對的 id）仍先回 404，所以錯誤先接住、確認球員存在後再丟
    const [playerRes, statusRes, positions] = await Promise.all([
      supabaseAdmin.from('player_list').select('player_id, name, team, identity, batter_or_pitcher').eq('player_id', playerId).maybeSingle(),
      supabaseAdmin.from('real_life_player_status').select('status').eq('player_id', playerId).maybeSingle(),
      getPositionMap(supabaseAdmin, [playerId]).then((map) => ({ map }), (error) => ({ error })),
    ]);
    if (playerRes.error || !playerRes.data) {
      return NextResponse.json({ success: false, error: '找不到這位球員' }, { status: 404 });
    }
    if (positions.error) throw positions.error;

    // 今日（台灣日期）一軍賽事：和球員頁、陣容頁同樣的格式；有轉隊的球員用「今天」所屬的球隊對賽程
    const today = getTaiwanDateString();
    const f = await testDataFilters(leagueId);
    const [{ data: games }, history, pctMap] = await Promise.all([
      f.sched(supabaseAdmin.from('cpbl_schedule').select('*').eq('date', today).eq('major_game', true)),
      getTeamHistory().catch(() => null),
      getRosterPercentageMap(supabaseAdmin).catch(() => ({})),
    ]);
    const team = history ? teamOn(history, playerRes.data.player_id, today, playerRes.data.team) : playerRes.data.team;
    let gameInfo = null;
    for (const g of games || []) {
      if (g.home !== team && g.away !== team) continue;
      const isHome = g.home === team;
      gameInfo = {
        opponent: isHome ? g.away : g.home,
        is_home: isHome,
        time: g.time || null,
        away_team_score: g.away_team_score,
        home_team_score: g.home_team_score,
        is_postponed: g.is_postponed,
      };
      break;
    }

    return NextResponse.json({
      success: true,
      player: {
        ...playerRes.data,
        team,
        game_info: gameInfo,
        roster_percentage: pctMap?.[playerRes.data.player_id] ?? 0,
        real_life_status: statusRes.data?.status || 'Active',
        position_list: positions.map[playerRes.data.player_id] || null,
      },
    });
  } catch (err) {
    console.error('player-basic error:', err);
    return NextResponse.json({ success: false, error: '系統錯誤' }, { status: 500 });
  }
}
