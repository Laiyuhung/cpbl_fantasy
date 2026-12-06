import { NextResponse } from 'next/server';
import { getSessionUserId, forwardAuthHeaders } from '@/lib/auth'
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function GET(request, { params }) {
  try {
    const { leagueId } = await params;
    if (!leagueId) {
      return NextResponse.json({ success: false, error: 'League ID is required' }, { status: 400 });
    }

    const userId = await getSessionUserId()

    if (!userId) {
      return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
    }

    const origin = new URL(request.url).origin;
    const todayDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
    const defaultTimeWindow = '2027 Season';
    // 交易、觀察名單、陣容、Add 次數都會驗證登入身分，所以要把 cookie 轉送過去
    const authHeaders = await forwardAuthHeaders();

    // 全部請求同時送出（原本分成「先等先發名單 → 再等 5 支 → 再等 6 支」三批）
    const [
      playersRes, ownershipsRes, leagueRes, settingsRes, eliminatedData, todayRes,
      rosterRes, acquisitionsRes, tradesRes, watchedRes, battingStatsRes, rankingsRes,
    ] = await Promise.all([
      fetch(`${origin}/api/playerslist?available=true`, { cache: 'no-store' }),
      fetch(`${origin}/api/league/${leagueId}/ownership`, { cache: 'no-store' }),
      fetch(`${origin}/api/league/${leagueId}`, { cache: 'no-store' }),
      fetch(`${origin}/api/league-settings?league_id=${leagueId}`, { cache: 'no-store' }),
      supabaseAdmin
        .from('league_playoff_eliminated')
        .select('*')
        .eq('league_id', leagueId)
        .eq('eliminated', true),
      fetch(`${origin}/api/starting-status?date=${todayDate}`, { cache: 'no-store' }),
      fetch(`${origin}/api/league/${leagueId}/roster?manager_id=${userId}&game_date=${todayDate}`, { cache: 'no-store', headers: authHeaders }),
      fetch(`${origin}/api/league/${leagueId}/acquisitions?manager_id=${userId}`, { cache: 'no-store', headers: authHeaders }),
      fetch(`${origin}/api/trade/list?league_id=${leagueId}&manager_id=${userId}`, { cache: 'no-store', headers: authHeaders }),
      fetch(`${origin}/api/watched?league_id=${leagueId}&manager_id=${userId}`, { cache: 'no-store', headers: authHeaders }),
      fetch(`${origin}/api/playerStats/batting-summary?time_window=${encodeURIComponent(defaultTimeWindow)}&league_id=${encodeURIComponent(leagueId)}`, { cache: 'no-store' }),
      fetch(`${origin}/api/league/${leagueId}/rankings?time_window=${encodeURIComponent(defaultTimeWindow)}`, { cache: 'no-store' }),
    ]);

    const [
      playersData, ownershipsData, leagueData, settingsData, todayData,
      rosterData, acquisitionsData, tradesData, watchedData, battingStatsData, rankingsData,
    ] = await Promise.all([
      playersRes.json(),
      ownershipsRes.json(),
      leagueRes.json(),
      settingsRes.json(),
      todayRes.json().catch(() => null),
      rosterRes.json().catch(() => null),
      acquisitionsRes.json().catch(() => null),
      tradesRes.json().catch(() => null),
      watchedRes.json().catch(() => null),
      battingStatsRes.json().catch(() => null),
      rankingsRes.json().catch(() => null),
    ]);

    if (!playersRes.ok || !playersData?.success) {
      return NextResponse.json({ success: false, error: playersData?.error || 'Failed to load players' }, { status: playersRes.status || 500 });
    }

    if (!ownershipsRes.ok || !ownershipsData?.success) {
      return NextResponse.json({ success: false, error: ownershipsData?.error || 'Failed to load ownerships' }, { status: ownershipsRes.status || 500 });
    }

    if (!leagueRes.ok || !leagueData?.success) {
      return NextResponse.json({ success: false, error: leagueData?.error || 'Failed to load league data' }, { status: leagueRes.status || 500 });
    }

    if (!settingsRes.ok || !settingsData?.success) {
      return NextResponse.json({ success: false, error: settingsData?.error || 'Failed to load league settings' }, { status: settingsRes.status || 500 });
    }

    const initialRosterLockMap = {};
    if (rosterRes.ok && rosterData?.success && Array.isArray(rosterData.roster)) {
      rosterData.roster.forEach((item) => {
        initialRosterLockMap[String(item.player_id)] = item;
      });
    }

    const activeTradePlayerIds = new Set();
    if (tradesRes.ok && tradesData?.success && Array.isArray(tradesData.trades)) {
      tradesData.trades.forEach((trade) => {
        const status = String(trade.status || '').toLowerCase();
        if (status === 'pending' || status === 'accepted') {
          (trade.initiator_player_ids || []).forEach((id) => activeTradePlayerIds.add(id));
          (trade.recipient_player_ids || []).forEach((id) => activeTradePlayerIds.add(id));
        }
      });
    }

    const playerStats = {};
    if (battingStatsRes.ok && battingStatsData?.success && Array.isArray(battingStatsData.stats)) {
      battingStatsData.stats.forEach((stat) => {
        playerStats[stat.player_id] = stat;
      });
    }

    const playerRankings = {};
    if (rankingsRes.ok && rankingsData?.success && Array.isArray(rankingsData.rankings)) {
      rankingsData.rankings.forEach((row) => {
        playerRankings[row.player_id] = row.rank;
      });
    }

    return NextResponse.json({
      success: true,
      apiIntegrationBeta: true,
      players: playersData.players || [],
      ownerships: ownershipsData.ownerships || [],
      league: leagueData,
      settings: settingsData,
            startingStatus: todayData?.success
              ? {
                  lineup_by_player_id: todayData.lineup_by_player_id || {},
                  lineup_teams: todayData.lineup_teams || [],
                  pitcher_player_ids: todayData.pitcher_player_ids || [],
                }
              : null,
            acquisitionData: acquisitionsData?.success ? acquisitionsData : null,
            activeTradePlayerIds: Array.from(activeTradePlayerIds),
            watchedIds: watchedData?.success ? (watchedData.watchedIds || []) : [],
            myRosterLockMap: initialRosterLockMap,
            playerStats,
            playerRankings,
            timeWindow: defaultTimeWindow,
            eliminated: eliminatedData?.data || [],
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 });
  }
}
