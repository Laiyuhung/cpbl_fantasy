import { NextResponse } from 'next/server';
import { requireLeagueReadable } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getPlayerRanks } from '@/lib/server/playerRanks';
import { GET as getPlayerStats } from '@/app/api/playerStats/player/[playerId]/route';
import { getOwnershipPeriods } from '@/lib/server/ownershipPeriods';
import { GET as getRecentGames } from '@/app/api/playerStats/recent-games/route';

// 球員詳細視窗要的資料，一次回傳（原本要打 4 支 API，其中名次要抓 8 次完整排行榜）：
//   設定的數據項目、各時間區間的數據、各區間的聯盟名次、近期比賽。
// 各部分在伺服器端同時進行，名次另有記憶體快取。
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params;
    const { searchParams } = new URL(request.url);
    const playerId = searchParams.get('player_id');
    const type = searchParams.get('type'); // 'batter' | 'pitcher'（可省略）
    const team = searchParams.get('team');

    if (!leagueId || !playerId || playerId === 'undefined' || playerId === 'null') {
      return NextResponse.json({ success: false, error: '缺少聯盟或球員' }, { status: 400 });
    }

    const { errorResponse: readError } = await requireLeagueReadable(leagueId);
    if (readError) return readError;

    const origin = new URL(request.url).origin;
    const statsQuery = new URLSearchParams({ league_id: leagueId });
    if (type) statsQuery.set('type', type);

    const gamesQuery = new URLSearchParams({ player_id: playerId, type: type === 'pitcher' ? 'pitcher' : 'batter', league_id: leagueId });
    if (team) gamesQuery.set('team', team);

    const settled = await Promise.allSettled([
      supabaseAdmin
        .from('league_settings')
        .select('scoring_type, batter_stat_categories, pitcher_stat_categories, roster_positions')
        .eq('league_id', leagueId)
        .single(),
      getPlayerStats(new Request(`${origin}/api/playerStats/player/${playerId}?${statsQuery}`), { params: Promise.resolve({ playerId }) }).then((r) => r.json()),
      getRecentGames(new Request(`${origin}/api/playerStats/recent-games?${gamesQuery}`)).then((r) => r.json()),
      getPlayerRanks(leagueId, playerId),
      getOwnershipPeriods(leagueId, playerId, type === 'pitcher'),
    ]);

    const [settingsRes, statsRes, gamesRes, ranksRes, ownershipRes] = settled;
    const settings = settingsRes.status === 'fulfilled' ? settingsRes.value.data : null;
    const stats = statsRes.status === 'fulfilled' ? statsRes.value : null;
    const games = gamesRes.status === 'fulfilled' ? gamesRes.value : null;

    const body = {
      success: Boolean(stats?.success),
      error: stats?.success ? undefined : (stats?.error || '讀取數據失敗'),
      settings: settings
        ? {
            scoring_type: settings.scoring_type || '',
            batter_stat_categories: settings.batter_stat_categories || [],
            pitcher_stat_categories: settings.pitcher_stat_categories || [],
            roster_positions: settings.roster_positions || null, // 標頭的守位只列出這個聯盟有的位置
          }
        : null,
      batting: stats?.batting || {},
      pitching: stats?.pitching || {},
      isPitcher: Boolean(stats?.isPitcher),
      dnp: stats?.dnp || {},
      minor: stats?.minor || {}, // 二軍期間（球隊已登錄、球員沒有數據）→ 分段數據顯示「二軍」
      ranks: ranksRes.status === 'fulfilled' ? ranksRes.value : {},
      recentGames: games?.success ? (games.games || []) : [],
      ownershipPeriods: ownershipRes.status === 'fulfilled' ? ownershipRes.value : null, // 持有區間分頁；SQL 還沒跑時為 null
    };

    return NextResponse.json(body, { headers: { 'Cache-Control': 'private, max-age=30, stale-while-revalidate=60' } });
  } catch (err) {
    console.error('player-detail error:', err);
    return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
  }
}
