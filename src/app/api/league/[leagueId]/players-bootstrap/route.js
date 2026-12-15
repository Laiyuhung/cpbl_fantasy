import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth'
import { callRoute } from '@/lib/server/internalApi'
import { getStatsSummary } from '@/lib/server/statsSummary'
import { GET as getPlayersList } from '@/app/api/playerslist/route'
import { GET as getOwnership } from '@/app/api/league/[leagueId]/ownership/route'
import { loadLeagueOverview } from '@/lib/server/loaders/leagueOverview'
import { GET as getLeagueSettings } from '@/app/api/league-settings/route'
import { loadStartingStatus } from '@/lib/server/loaders/startingStatus'
import { GET as getRoster } from '@/app/api/league/[leagueId]/roster/route'
import { GET as getAcquisitions } from '@/app/api/league/[leagueId]/acquisitions/route'
import { loadTradeList } from '@/lib/server/loaders/tradeList'
import { loadWatched } from '@/lib/server/loaders/watched'
import { loadRankings } from '@/lib/server/loaders/rankings'
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { friendlyError, ApiError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season';

async function handleGet(request, { params }) {
  try {
    const { leagueId } = await params;
    if (!leagueId) {
      return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
    }

    // 必須是這個聯盟的成員（或網站管理員）；原本只檢查「有登入」，任何登入的人都能讀別人聯盟的資料（#70）
    const { userId, errorResponse: memberError } = await requireLeagueMember(leagueId)
    if (memberError) return memberError

    const origin = new URL(request.url).origin;
    const todayDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
    const defaultTimeWindow = DEFAULT_TIME_WINDOW;
    // 直接呼叫各支 route 的處理函式（同一個請求內完成，不再用 HTTP 打自己）；登入身分由 cookies() 取得
    const call = (handler, path, params) => callRoute(handler, origin, path, params);
    // 選用的資料：呼叫丟出錯誤（例如確認聯盟成員時資料庫暫時出錯）時降級成「沒有這份資料」，頁面照常載入（和原本用 HTTP 呼叫時一樣）
    const optional = (handler, path, params) => call(handler, path, params).catch(() => ({ ok: false, status: 500, json: async () => null }));
    const p = { leagueId };
    // loader 直接呼叫（過渡：包成和 Response 一樣的 ok／status／json()，下面的處理邏輯不用改）
    const viaLoader = (fn) => fn().then(
      (data) => ({ ok: true, status: 200, json: async () => data }),
      (e) => ({ ok: false, status: e?.status || 500, json: async () => ({ success: false, error: e instanceof ApiError ? e.message : '伺服器發生錯誤' }) }),
    );

    // 全部請求同時送出（原本分成「先等先發名單 → 再等 5 支 → 再等 6 支」三批）
    const [
      playersRes, ownershipsRes, leagueRes, settingsRes, eliminatedData, todayRes,
      rosterRes, acquisitionsRes, tradesRes, watchedRes, battingStatsRes, rankingsRes,
    ] = await Promise.all([
      call(getPlayersList, '/api/playerslist?available=true&hide_test=1'), // hide_test：管理員也拿到和一般玩家一樣、不含模擬賽程的版本（和原本 HTTP 呼叫時一樣）
      call(getOwnership, `/api/league/${leagueId}/ownership?hide_test=1`, p),
      viaLoader(() => loadLeagueOverview(leagueId)),
      call(getLeagueSettings, `/api/league-settings?league_id=${leagueId}`),
      supabaseAdmin
        .from('league_playoff_eliminated')
        .select('manager_id, eliminated')
        .eq('league_id', leagueId)
        .eq('eliminated', true),
      viaLoader(async () => ({ success: true, date: todayDate, ...(await loadStartingStatus(todayDate)) })),
      optional(getRoster, `/api/league/${leagueId}/roster?manager_id=${userId}&game_date=${todayDate}`, p),
      optional(getAcquisitions, `/api/league/${leagueId}/acquisitions?manager_id=${userId}`, p),
      viaLoader(async () => ({ success: true, ...(await loadTradeList(leagueId, userId)) })),
      viaLoader(() => loadWatched(leagueId, userId)),
      getStatsSummary({ type: 'batting', timeWindow: defaultTimeWindow, leagueId }).then((stats) => ({ ok: true, json: async () => ({ success: true, stats }) }), () => ({ ok: false, json: async () => null })),
      viaLoader(() => loadRankings(leagueId, defaultTimeWindow)),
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
      return NextResponse.json({ success: false, error: playersData?.error || '讀取球員失敗' }, { status: playersRes.status || 500 });
    }

    if (!ownershipsRes.ok || !ownershipsData?.success) {
      return NextResponse.json({ success: false, error: ownershipsData?.error || '讀取持有資料失敗' }, { status: ownershipsRes.status || 500 });
    }

    if (!leagueRes.ok || !leagueData?.success) {
      return NextResponse.json({ success: false, error: leagueData?.error || '讀取聯盟資料失敗' }, { status: leagueRes.status || 500 });
    }

    if (!settingsRes.ok || !settingsData?.success) {
      return NextResponse.json({ success: false, error: settingsData?.error || '讀取聯盟設定失敗' }, { status: settingsRes.status || 500 });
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
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}

export const GET = withTiming(handleGet)
