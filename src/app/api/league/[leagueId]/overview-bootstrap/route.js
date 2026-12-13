import { getClinchedManagerIds } from '@/lib/server/clinchedPlayoffs';
import supabase from '@/lib/server/supabaseAdmin';
import { testDataFilters } from '@/lib/server/testData';
import { NextResponse } from 'next/server';
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import { getLeagueOverviewData } from '@/lib/server/getLeagueOverviewData';
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule';
import { pagedQuery } from '@/lib/server/pagedQuery'
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import { withTiming } from '@/lib/server/handler'

function getTaiwanDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

async function handleGet(request, { params }) {
  try {
    const { leagueId } = await params;
    const userId = await getSessionUserId()

    if (!userId) {
      return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 });
    }

    const payload = await getLeagueOverviewData(supabase, leagueId);
    const currentWeek = getCurrentWeekFromSchedule(payload.schedule);

    const todayDate = getTaiwanDateString();
    const tdf = await testDataFilters(leagueId);

    const [managerRes, siteAdmin, matchupsRes, bracketsRes, standingsRes, liveStandingsRes, waiverPriorityRes, transRes, waiverRes, watchedRes, todayGamesRes, startingLineupRes, startingPitcherRes, ownershipRes, rosterPercentageMap, playoffSeedsRes, eliminatedRes, settingsRes] = await Promise.all([
      supabase
        .from('managers')
        .select('name, email_verified')
        .eq('manager_id', userId)
        .maybeSingle(),
      isSiteAdmin(userId),
      supabase
        .from('league_matchups')
        .select('*')
        .eq('league_id', leagueId)
        .eq('week_number', currentWeek),
      supabaseAdmin
        .from('league_playoff_bracket')
        .select('*')
        .eq('league_id', leagueId)
        .order('round_number', { ascending: true }),
      supabase
        .from('v_league_standings')
        .select('*')
        .eq('league_id', leagueId)
        .order('rank', { ascending: true }),
      supabaseAdmin
        .from('v_live_league_standings')
        .select('*')
        .eq('league_id', leagueId)
        .order('rank', { ascending: true }),
      supabase
        .from('waiver_priority')
        .select('manager_id, rank')
        .eq('league_id', leagueId),
      pagedQuery(() => supabaseAdmin
        .from('transactions')
        .select('*')
        .eq('league_id', leagueId)
        .order('transaction_time', { ascending: false })
        .order('transaction_id', { ascending: false })),
      supabaseAdmin
        .from('waiver_claims')
        .select('*')
        .eq('league_id', leagueId)
        .not('status', 'in', '("pending","canceled")')
        .lte('off_waiver', taiwanToday())
        .order('updated_at', { ascending: false }),
      supabaseAdmin
        .from('watched_players')
        .select('player_id')
        .eq('league_id', leagueId)
        .eq('manager_id', userId),
      tdf.sched(supabaseAdmin
        .from('cpbl_schedule')
        .select('*')
        .eq('date', todayDate)
        .eq('major_game', true)),
      supabaseAdmin
        .from('starting_lineup')
        .select('team, player_id, batting_no')
        .eq('date', todayDate),
      supabaseAdmin
        .from('starting_pitcher')
        .select('player_id')
        .eq('date', todayDate),
      supabaseAdmin
        .from('league_player_ownership')
        .select('player_id, league_id, manager_id, status')
        .eq('league_id', leagueId),
      // 持有率：全站掃描很重，改用共用的 60 秒快取（和陣容頁、球員頁同一份）
      getRosterPercentageMap(supabaseAdmin).catch(() => ({})),
      supabaseAdmin
        .from('league_playoff_seeds')
        .select('*')
        .eq('league_id', leagueId)
        .order('seed', { ascending: true }),
      supabaseAdmin
        .from('league_playoff_eliminated')
        .select('manager_id, eliminated')
        .eq('league_id', leagueId)
        .eq('eliminated', true),
      supabase
        .from('league_settings')
        .select('lock_eliminated_teams')
        .eq('league_id', leagueId)
        .single(),
    ]);

    if (managerRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(managerRes.error) }, { status: 500 });
    }


    if (matchupsRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(matchupsRes.error) }, { status: 500 });
    }

    if (bracketsRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(bracketsRes.error) }, { status: 500 });
    }

    if (standingsRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(standingsRes.error) }, { status: 500 });
    }

    if (liveStandingsRes.error) {
      console.warn('Warning: Failed to fetch live standings:', liveStandingsRes.error.message);
      // Don't fail - live standings are optional
    }

    if (transRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(transRes.error) }, { status: 500 });
    }

    if (waiverRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(waiverRes.error) }, { status: 500 });
    }

    if (watchedRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(watchedRes.error) }, { status: 500 });
    }

    if (todayGamesRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(todayGamesRes.error) }, { status: 500 });
    }

    if (startingLineupRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(startingLineupRes.error) }, { status: 500 });
    }

    if (startingPitcherRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(startingPitcherRes.error) }, { status: 500 });
    }

    if (ownershipRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(ownershipRes.error) }, { status: 500 });
    }

    const ownershipRows = (ownershipRes.data || []).filter((row) => {
      const status = String(row.status || '').trim().toLowerCase();
      return status === 'on team' || status === 'waiver';
    });

    // 已確定晉級季後賽（只看結算戰績；即時戰績不標示）
    const clinchedIds = await getClinchedManagerIds(supabase, leagueId, { standings: standingsRes.data, league: payload.league, status: payload.status });
    const standingsWithWaiver = (standingsRes.data || []).map((team) => {
      const waiver = waiverPriorityRes.data?.find((w) => w.manager_id === team.manager_id);
      return {
        ...team,
        waiver_rank: waiver ? waiver.rank : '-',
        clinched_playoffs: clinchedIds.has(team.manager_id),
      };
    });

    const liveStandingsWithWaiver = (liveStandingsRes.data || []).map((team) => {
      const waiver = waiverPriorityRes.data?.find((w) => w.manager_id === team.manager_id);
      return {
        ...team,
        waiver_rank: waiver ? waiver.rank : '-',
      };
    });

    const playerIds = new Set();
    (transRes.data || []).forEach((t) => {
      if (t.player_id) playerIds.add(t.player_id);
    });
    (waiverRes.data || []).forEach((w) => {
      if (w.player_id) playerIds.add(w.player_id);
      if (w.drop_player_id) playerIds.add(w.drop_player_id);
    });

    const memberMap = {};
    (payload.members || []).forEach((m) => {
      memberMap[m.manager_id] = m.nickname;
    });

    let playerMap = {};
    if (playerIds.size > 0) {
      const ids = Array.from(playerIds);
      const [playersRes, batterPosRes, pitcherPosRes] = await Promise.all([
        supabaseAdmin
          .from('player_list')
          .select('player_id, name, batter_or_pitcher, team')
          .in('player_id', ids),
        supabaseAdmin
          .from('v_batter_positions')
          .select('player_id, position_list')
          .in('player_id', ids),
        supabaseAdmin
          .from('v_pitcher_positions')
          .select('player_id, position_list')
          .in('player_id', ids),
      ]);

      const posMap = {};
      (batterPosRes.data || []).forEach((p) => {
        posMap[p.player_id] = p.position_list;
      });
      (pitcherPosRes.data || []).forEach((p) => {
        posMap[p.player_id] = p.position_list;
      });

      if (!playersRes.error && playersRes.data) {
        playersRes.data.forEach((p) => {
          playerMap[p.player_id] = {
            ...p,
            position_list: posMap[p.player_id],
            roster_percentage: rosterPercentageMap[p.player_id] ?? 0,
          };
        });
      }
    }

    const transactions = (transRes.data || []).map((t) => ({
      ...t,
      player: playerMap[t.player_id] || { name: 'Unknown' },
      manager: { nickname: memberMap[t.manager_id] || 'Unknown' },
    }));

    const waivers = (waiverRes.data || []).map((w) => ({
      ...w,
      player: playerMap[w.player_id] || { name: 'Unknown' },
      drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
      manager: { nickname: memberMap[w.manager_id] || 'Unknown' },
    }));

    const lineupByPlayerId = {};
    const lineupTeams = new Set();
    (startingLineupRes.data || []).forEach((row) => {
      if (row.team) lineupTeams.add(row.team);
      if (row.player_id && row.batting_no != null) {
        lineupByPlayerId[String(row.player_id)] = Number(row.batting_no);
      }
    });

    const startingStatus = {
      lineup_by_player_id: lineupByPlayerId,
      lineup_teams: Array.from(lineupTeams),
      pitcher_player_ids: (startingPitcherRes.data || []).map((row) => String(row.player_id)).filter(Boolean),
    };

    const isAdmin = siteAdmin;

    return NextResponse.json({ success: true,
      ...payload,
      apiIntegrationBeta: true,
      user: {
        manager_id: userId,
        name: managerRes.data?.name || '',
        email_verified: Boolean(managerRes.data?.email_verified),
        is_admin: isAdmin,
        isAdmin,
      },
      todayDate,
      todayScheduleGames: todayGamesRes.data || [],
      currentWeek,
      matchups: matchupsRes.data || [],
      brackets: bracketsRes.data || [],
      standings: standingsWithWaiver,
      transactions,
      waivers,
      watchedIds: (watchedRes.data || []).map((w) => w.player_id),
      ownerships: ownershipRows,
      startingStatus,
      liveStandings: liveStandingsWithWaiver,
      rosterPercentageMap,
      playoffSeeds: playoffSeedsRes.data || [],
      eliminated: eliminatedRes.data || [],
      lockEliminatedTeams: settingsRes.data?.lock_eliminated_teams || 'No',
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;

    if (statusCode === 404) {
      return NextResponse.json(
        { success: false, error: '找不到這個聯盟' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { success: false, error: friendlyError(error, '伺服器發生錯誤') },
      { status: statusCode }
    );
  }
}

export const GET = withTiming(handleGet)
