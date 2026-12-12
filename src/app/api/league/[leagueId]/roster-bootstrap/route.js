import supabase from '@/lib/server/supabaseAdmin';
import { testDataFilters } from '@/lib/server/testData';
import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/server/auth'
import { getLeagueOverviewData } from '@/lib/server/getLeagueOverviewData';
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams';
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots';
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule';
import { pagedQuery } from '@/lib/server/pagedQuery'
import {
  FANTASY_POINTS_SCORING_TYPE,
  buildCategoryWeights,
  calculateFantasyPoints,
} from '@/lib/shared/fantasyPoints';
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

function getInitialDateFromSchedule(schedule) {
  if (!Array.isArray(schedule) || schedule.length === 0) {
    return getTaiwanDateString();
  }

  const todayStr = getTaiwanDateString();
  const firstDate = schedule[0].week_start;
  const lastDate = schedule[schedule.length - 1].week_end;

  if (todayStr < firstDate) return firstDate;
  if (todayStr > lastDate) return lastDate;

  const current = schedule.find((week) => todayStr >= week.week_start && todayStr <= week.week_end);
  return current?.week_start && current?.week_end ? todayStr : firstDate;
}

function parseAcquisitionLimit(limitValue) {
  const parsed = parseInt(limitValue, 10);
  return Number.isNaN(parsed) ? Infinity : parsed;
}

function formatDateRange(start, end) {
  if (!start || !end) return '';
  const startObj = new Date(start);
  const endObj = new Date(end);
  return `${startObj.getMonth() + 1}/${startObj.getDate()} - ${endObj.getMonth() + 1}/${endObj.getDate()}`;
}

function buildPlayerStatMap(rows = [], type = 'batting', leagueSettings = null) {
  const map = {};

  if (type === 'batting') {
    rows.forEach((row) => {
      if (!row.player_id) return;
      map[row.player_id] = {
        player_id: row.player_id,
        player_name: row.player_name,
        time_window: row.time_window,
        r: row.r || 0,
        hr: row.hr || 0,
        rbi: row.rbi || 0,
        sb: row.sb || 0,
        cs: row.cs || 0,
        k: row.k || 0,
        avg: row.avg || 0,
        '1b': row['1b'] || 0,
        '2b': row['2b'] || 0,
        '3b': row['3b'] || 0,
        ab: row.ab || 0,
        bb: row.bb || 0,
        cyc: row.cyc || 0,
        gidp: row.gidp || 0,
        gp: row.gp || 0,
        h: row.h || 0,
        hbp: row.hbp || 0,
        obp: row.obp || 0,
        ops: row.ops || 0,
        pa: row.pa || 0,
        sf: row.sf || 0,
        sh: row.sh || 0,
        slg: row.slg || 0,
        tb: row.tb || 0,
        xbh: row.xbh || 0,
        fp: row.fp,
      };
    });
  } else {
    rows.forEach((row) => {
      if (!row.player_id) return;
      map[row.player_id] = {
        ...row,
      };
    });
  }

  return map;
}

async function getRosterForManager(leagueId, managerId, gameDate) {
  const { data: rosterData, error: rosterError } = await supabaseAdmin
    .from('league_roster_positions')
    .select(`
      *,
      player:player_list (
        player_id,
        name,
        team,
        batter_or_pitcher,
        identity
      )
    `)
    .eq('league_id', leagueId)
    .eq('manager_id', managerId)
    .eq('game_date', gameDate);

  if (rosterError) throw rosterError;

  // 只查這個陣容裡的球員（原本是整張表全抓，再自己挑）
  const rosterPlayerIds = Array.from(new Set((rosterData || []).map((item) => item.player_id).filter(Boolean)));
  const emptyRows = Promise.resolve({ data: [] });
  const [batterPositions, pitcherPositions, realLifeStatus, scheduleData] = await Promise.all([
    rosterPlayerIds.length ? supabaseAdmin.from('v_batter_positions').select('player_id, position_list').in('player_id', rosterPlayerIds) : emptyRows,
    rosterPlayerIds.length ? supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').in('player_id', rosterPlayerIds) : emptyRows,
    rosterPlayerIds.length ? supabaseAdmin.from('real_life_player_status').select('player_id, status').in('player_id', rosterPlayerIds) : emptyRows,
    (await testDataFilters(leagueId)).sched(supabaseAdmin.from('cpbl_schedule').select('*').eq('date', gameDate).eq('major_game', true)),
  ]);

  const positionMap = {};
  (batterPositions.data || []).forEach((bp) => {
    positionMap[bp.player_id] = bp.position_list;
  });
  (pitcherPositions.data || []).forEach((pp) => {
    positionMap[pp.player_id] = pp.position_list;
  });

  const statusMap = {};
  (realLifeStatus.data || []).forEach((row) => {
    statusMap[row.player_id] = row.status;
  });

  const gameMap = {};
  (scheduleData.data || []).forEach((game) => {
    // Validate time field - must be a valid timestamp string
    const validTime = game.time && typeof game.time === 'string' ? game.time : null;
    
    gameMap[game.home] = {
      opponent: game.away,
      is_home: true,
      time: validTime,
      place: game.place || 'Stadium',
      away_team_score: game.away_team_score,
      home_team_score: game.home_team_score,
      is_postponed: game.is_postponed,
    };
    gameMap[game.away] = {
      opponent: game.home,
      is_home: false,
      time: validTime,
      place: game.place || 'Stadium',
      away_team_score: game.away_team_score,
      home_team_score: game.home_team_score,
      is_postponed: game.is_postponed,
    };
  });

  const positionOrder = {
    C: 1, '1B': 2, '2B': 3, '3B': 4, SS: 5, CI: 6, MI: 7, LF: 8, CF: 9, RF: 10, OF: 11,
    Util: 12, SP: 13, RP: 14, P: 15, BN: 16, NA: 17,
  };

  // 球員「這一天」所屬的球隊（轉隊生效日前後各用各的球隊對賽程）
  const teamHistory = await getTeamHistory();

  const roster = (rosterData || []).map((item) => {
    const defaultPos = item.player?.batter_or_pitcher === 'pitcher' ? 'P' : 'Util';
    const posList = positionMap[item.player_id] || defaultPos;
    const team = teamOn(teamHistory, item.player_id, gameDate, item.player?.team);
    const gameInfo = team ? gameMap[team] : null;

    return {
      ...item,
      name: item.player?.name,
      team,
      position_list: posList,
      batter_or_pitcher: item.player?.batter_or_pitcher,
      identity: item.player?.identity,
      real_life_status: statusMap[item.player_id] || 'UNREGISTERED',
      game_info: gameInfo,
    };
  }).sort((a, b) => (positionOrder[a.position] || 99) - (positionOrder[b.position] || 99));

  return roster;
}

async function getStartingStatus(date) {
  const [lineupRes, pitcherRes] = await Promise.all([
    supabaseAdmin.from('starting_lineup').select('team, player_id, batting_no').eq('date', date),
    supabaseAdmin.from('starting_pitcher').select('player_id').eq('date', date),
  ]);

  if (lineupRes.error) throw lineupRes.error;
  if (pitcherRes.error) throw pitcherRes.error;

  const lineupByPlayerId = {};
  const lineupTeams = new Set();

  (lineupRes.data || []).forEach((row) => {
    if (row.team) lineupTeams.add(row.team);
    if (row.player_id && row.batting_no != null) {
      lineupByPlayerId[String(row.player_id)] = Number(row.batting_no);
    }
  });

  const pitcherPlayerIds = (pitcherRes.data || []).map((row) => String(row.player_id)).filter(Boolean);

  return {
    lineup_by_player_id: lineupByPlayerId,
    lineup_teams: Array.from(lineupTeams),
    pitcher_player_ids: pitcherPlayerIds,
  };
}

async function getWeeklyIp(leagueId, managerId, date) {
  // 設定與本週賽程互不依賴，同時查
  const [settingsRes, weekRes] = await Promise.all([
    supabaseAdmin
      .from('league_settings')
      .select('max_acquisitions_per_week')
      .eq('league_id', leagueId)
      .single(),
    supabaseAdmin
      .from('league_schedule')
      .select('week_number, week_start, week_end')
      .eq('league_id', leagueId)
      .lte('week_start', date)
      .gte('week_end', date)
      .single(),
  ]);
  const settings = settingsRes.data;
  const weekData = weekRes.data;

  const baseLimit = parseAcquisitionLimit(settings?.max_acquisitions_per_week || 'No maximum');

  if (!weekData) {
    return { ip: 0, weekNumber: null, addCount: 0, weeklyAddLimit: null, weeklyAddWeek: '' };
  }

  const startTw = new Date(`${weekData.week_start}T00:00:00+08:00`);
  const endTw = new Date(`${weekData.week_end}T23:59:59.999+08:00`);

  // 週 IP、本週 Add 次數、本週涵蓋的賽程週數：三個查詢同時進行
  const [statsRes, addRes, weekCountRes] = await Promise.all([
    supabaseAdmin
      .from('v_weekly_manager_stats')
      .select('p_ip')
      .eq('league_id', leagueId)
      .eq('manager_id', managerId)
      .eq('week_number', weekData.week_number)
      .single(),
    supabaseAdmin
      .from('transactions')
      .select('*', { count: 'exact', head: true })
      .eq('league_id', leagueId)
      .eq('manager_id', managerId)
      .in('transaction_type', ['ADD', 'WAIVER ADD'])
      .gte('transaction_time', startTw.toISOString())
      .lte('transaction_time', endTw.toISOString()),
    supabaseAdmin
      .from('schedule_date')
      .select('*', { count: 'exact', head: true })
      .gte('week_start', weekData.week_start)
      .lte('week_start', weekData.week_end),
  ]);

  if (weekCountRes.error) {
    throw weekCountRes.error;
  }

  const scheduleWeeksCount = weekCountRes.count;
  const multiplier = scheduleWeeksCount && scheduleWeeksCount > 0 ? scheduleWeeksCount : 1;
  const weeklyAddLimit = baseLimit === Infinity ? null : baseLimit * multiplier;

  return {
    ip: statsRes.data?.p_ip ?? 0,
    weekNumber: weekData.week_number,
    addCount: addRes.count || 0,
    weeklyAddLimit,
    weeklyAddWeek: formatDateRange(weekData.week_start, weekData.week_end),
    weekStart: weekData.week_start,
    weekEnd: weekData.week_end,
  };
}

async function getPlayerRosterAndStats(leagueId, gameDate) {
  const f = await testDataFilters(leagueId);
  const [batterStatsRes, pitcherStatsRes, leagueSettingsRes] = await Promise.all([
    f.stats(supabaseAdmin.from('batting_stats').select('*').eq('is_major', true).eq('game_date', gameDate)),
    f.stats(supabaseAdmin.from('pitching_stats').select('*').eq('is_major', true).eq('game_date', gameDate)),
    supabaseAdmin.from('league_settings').select('scoring_type, batter_stat_categories, pitcher_stat_categories').eq('league_id', leagueId).single(),
  ]);

  if (batterStatsRes.error) throw batterStatsRes.error;
  if (pitcherStatsRes.error) throw pitcherStatsRes.error;

  const battingMap = {};
  const battingRaw = batterStatsRes.data || [];
  battingRaw.forEach((row) => {
    const playerId = row.player_id || null;
    if (!playerId) return;
    if (!battingMap[playerId]) {
      battingMap[playerId] = {
        player_id: playerId,
        player_name: row.name,
        time_window: gameDate,
        r: 0, hr: 0, rbi: 0, sb: 0, cs: 0, k: 0, avg: 0, '1b': 0, '2b': 0, '3b': 0, ab: 0, bb: 0, cyc: 0, gidp: 0, gp: 0, h: 0, hbp: 0, obp: 0, ops: 0, pa: 0, sf: 0, sh: 0, slg: 0, tb: 0, xbh: 0,
      };
    }
    const p = battingMap[playerId];
    p.gp += 1;
    p.ab += row.at_bats || 0;
    p.r += row.runs || 0;
    p.h += row.hits || 0;
    p['2b'] += row.doubles || 0;
    p['3b'] += row.triples || 0;
    p.hr += row.home_runs || 0;
    p.rbi += row.rbis || 0;
    p.k += row.strikeouts || 0;
    p.bb += row.walks || 0;
    p.hbp += row.hbp || row.hit_by_pitch || 0;
    p.sh += row.sacrifice_bunts || 0;
    p.sf += row.sacrifice_flies || 0;
    p.sb += row.stolen_bases || 0;
    p.cs += row.caught_stealing || 0;
    p.gidp += row.double_plays || 0;
    p['1b'] += Math.max(0, (row.hits || 0) - (row.doubles || 0) - (row.triples || 0) - (row.home_runs || 0));
    p.xbh += (row.doubles || 0) + (row.triples || 0) + (row.home_runs || 0);
    p.tb += p['1b'] + (p['2b'] * 2) + (p['3b'] * 3) + (p.hr * 4);
    p.pa += p.ab + p.bb + p.hbp + p.sf + p.sh;
    p.avg = p.ab ? Number((p.h / p.ab).toFixed(3)) : 0;
    const obpDen = p.ab + p.bb + p.hbp + p.sf;
    p.obp = obpDen ? Number(((p.h + p.bb + p.hbp) / obpDen).toFixed(3)) : 0;
    p.slg = p.ab ? Number((p.tb / p.ab).toFixed(3)) : 0;
    p.ops = Number((p.obp + p.slg).toFixed(3));
    p.cyc = (p['1b'] >= 1 && p['2b'] >= 1 && p['3b'] >= 1 && p.hr >= 1) ? 1 : 0;
  });

  const pitchingMap = {};
  const pitchingRaw = pitcherStatsRes.data || [];
  pitchingRaw.forEach((row) => {
    const playerId = row.player_id || null;
    if (!playerId) return;
    if (!pitchingMap[playerId]) {
      pitchingMap[playerId] = {
        player_id: playerId,
        player_name: row.name,
        time_window: gameDate,
        app: 0, gs: 0, rapp: 0, ip: 0, out: 0, tbf: 0, pc: 0, w: 0, l: 0, hld: 0, sv: 0, 'sv+hld': 0, rw: 0, rl: 0, h: 0, hr: 0, k: 0, bb: 0, ibb: 0, hbp: 0, ra: 0, er: 0, qs: 0, cg: 0, sho: 0, pg: 0, nh: 0, era: 0, whip: 0, 'win%': 0, 'k/9': 0, 'bb/9': 0, 'k/bb': 0, 'h/9': 0, obpa: 0,
      };
    }
    const p = pitchingMap[playerId];
    const isStarter = row.position === 'SP';
    const isReliever = row.position === 'RP' || row.position === 'MR' || row.position === 'CL';
    const isWin = row.record === 'W';
    const isLoss = row.record === 'L';
    const rawIP = row.innings_pitched || 0;
    const outs = Math.floor(rawIP) * 3 + Math.round((rawIP % 1) * 10);
    p.app += 1;
    p.gs += isStarter ? 1 : 0;
    p.rapp += isReliever ? 1 : 0;
    p.ip += rawIP;
    p.out += outs;
    p.tbf += row.batters_faced || 0;
    p.pc += row.pitches_thrown || 0;
    if (isWin) p.w += 1;
    if (isLoss) p.l += 1;
    if (row.record === 'HLD') p.hld += 1;
    if (row.record === 'SV') p.sv += 1;
    if (isWin && isReliever) p.rw += 1;
    if (isLoss && isReliever) p.rl += 1;
    p['sv+hld'] = p.sv + p.hld;
    p.h += row.hits_allowed || 0;
    p.hr += row.home_runs_allowed || 0;
    p.k += row.strikeouts || 0;
    p.bb += row.walks || 0;
    p.ibb += row.ibb || 0;
    p.hbp += row.hbp || 0;
    p.ra += row.runs_allowed || 0;
    p.er += row.earned_runs || 0;
    if (rawIP >= 6 && (row.earned_runs || 0) <= 3) p.qs += 1;
    const isCG = row.complete_game === 1;
    if (isCG) {
      p.cg += 1;
      if ((row.runs_allowed || 0) === 0) p.sho += 1;
      if ((row.hits_allowed || 0) === 0) {
        p.nh += 1;
        if ((row.walks || 0) === 0 && (row.hbp || 0) === 0) p.pg += 1;
      }
    }
  });

  const leagueSettings = leagueSettingsRes.data || null;

  Object.values(pitchingMap).forEach((p) => {
    const ipRaw = p.out / 3;
    p.ip = `${Math.floor(p.out / 3)}.${p.out % 3}`;
    p.era = ipRaw ? Number((9 * p.er / ipRaw).toFixed(2)) : 0;
    p.whip = ipRaw ? Number(((p.bb + p.h) / ipRaw).toFixed(2)) : 0;
    p['win%'] = (p.w + p.l) > 0 ? Number((p.w / (p.w + p.l)).toFixed(3)) : 0;
    p['k/9'] = ipRaw ? Number((9 * p.k / ipRaw).toFixed(2)) : 0;
    p['bb/9'] = ipRaw ? Number((9 * p.bb / ipRaw).toFixed(2)) : 0;
    p['k/bb'] = p.bb > 0 ? Number((p.k / p.bb).toFixed(2)) : Number(p.k.toFixed(2));
    p['h/9'] = ipRaw ? Number((9 * p.h / ipRaw).toFixed(2)) : 0;
    p.obpa = p.tbf > 0 ? Number(((p.h + p.bb + p.hbp) / p.tbf).toFixed(3)) : 0;
  });

  let categoryWeights = { batter: {}, pitcher: {} };
  if (leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE) {
    const { data: weightRows, error: weightError } = await supabaseAdmin
      .from('league_stat_category_weights')
      .select('category_type, category_name, weight')
      .eq('league_id', leagueId);

    if (weightError) throw weightError;
    categoryWeights = buildCategoryWeights(weightRows || []);
  }

  const battingStats = Object.values(battingMap).map((stat) => ({
    ...stat,
    fp: leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE
      ? calculateFantasyPoints(stat, leagueSettings.batter_stat_categories || [], categoryWeights.batter)
      : null,
  }));

  const pitchingStats = Object.values(pitchingMap).map((stat) => ({
    ...stat,
    fp: leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE
      ? calculateFantasyPoints(stat, leagueSettings.pitcher_stat_categories || [], categoryWeights.pitcher)
      : null,
  }));

  return { battingStats, pitchingStats, leagueSettings };
}

async function getPlayersBootstrap() {
  const [playersRes, batterPosRes, pitcherPosRes, realStatusRes, rosterPercentageMap] = await Promise.all([
    pagedQuery(() => supabaseAdmin.from('player_list').select('*').order('add_date', { ascending: false }).order('player_id', { ascending: true })),
    pagedQuery(() => supabaseAdmin.from('v_batter_positions').select('player_id, position_list').order('player_id', { ascending: true })),
    pagedQuery(() => supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').order('player_id', { ascending: true })),
    pagedQuery(() => supabaseAdmin.from('real_life_player_status').select('player_id, status').order('player_id', { ascending: true })),
    getRosterPercentageMap(supabaseAdmin),
  ]);

  const positionMap = {};
  (batterPosRes.data || []).forEach((row) => { positionMap[row.player_id] = row.position_list; });
  (pitcherPosRes.data || []).forEach((row) => { positionMap[row.player_id] = row.position_list; });

  const statusMap = {};
  (realStatusRes.data || []).forEach((row) => { statusMap[row.player_id] = row.status; });

  const players = (playersRes.data || []).map((player) => ({
    ...player,
    position_list: positionMap[player.player_id] || null,
    real_life_status: statusMap[player.player_id] || 'UNREGISTERED',
    roster_percentage: rosterPercentageMap[player.player_id] ?? 0,
  }));

  return { players, rosterPercentageMap };
}

async function getTransactionsBootstrap(leagueId, managerId) {
  const [transRes, waiverRes, membersRes, watchedRes] = await Promise.all([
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
      .from('league_members')
      .select('manager_id, nickname')
      .eq('league_id', leagueId),
    supabaseAdmin
      .from('watched_players')
      .select('player_id')
      .eq('league_id', leagueId)
      .eq('manager_id', managerId),
  ]);

  if (transRes.error) throw transRes.error;
  if (waiverRes.error) throw waiverRes.error;
  if (membersRes.error) throw membersRes.error;
  if (watchedRes.error) throw watchedRes.error;

  const playerIds = new Set();
  transRes.data.forEach((t) => { if (t.player_id) playerIds.add(t.player_id); });
  waiverRes.data.forEach((w) => {
    if (w.player_id) playerIds.add(w.player_id);
    if (w.drop_player_id) playerIds.add(w.drop_player_id);
  });

  const memberMap = {};
  membersRes.data.forEach((m) => { memberMap[m.manager_id] = m.nickname; });

  let playerMap = {};
  if (playerIds.size > 0) {
    const ids = Array.from(playerIds);
    const [playersRes, batterPosRes, pitcherPosRes] = await Promise.all([
      supabaseAdmin.from('player_list').select('player_id, name, batter_or_pitcher, team').in('player_id', ids),
      supabaseAdmin.from('v_batter_positions').select('player_id, position_list').in('player_id', ids),
      supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').in('player_id', ids),
    ]);

    const posMap = {};
    (batterPosRes.data || []).forEach((row) => { posMap[row.player_id] = row.position_list; });
    (pitcherPosRes.data || []).forEach((row) => { posMap[row.player_id] = row.position_list; });

    (playersRes.data || []).forEach((player) => {
      playerMap[player.player_id] = {
        ...player,
        position_list: posMap[player.player_id],
      };
    });
  }

  return {
    transactions: (transRes.data || []).map((t) => ({
      ...t,
      player: playerMap[t.player_id] || { name: 'Unknown' },
      manager: { nickname: memberMap[t.manager_id] || 'Unknown' },
    })),
    waivers: (waiverRes.data || []).map((w) => ({
      ...w,
      player: playerMap[w.player_id] || { name: 'Unknown' },
      drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
      manager: { nickname: memberMap[w.manager_id] || 'Unknown' },
    })),
    watchedIds: (watchedRes.data || []).map((row) => row.player_id),
    pendingTradeCount: null,
    activeTradePlayerIds: [],
  };
}

// 精簡版用：關注清單 + 進行中的交易（取代整包交易紀錄）
async function getWatchedAndTrades(leagueId, managerId) {
  const [watchedRes, tradesRes] = await Promise.all([
    supabaseAdmin.from('watched_players').select('player_id').eq('league_id', leagueId).eq('manager_id', managerId),
    supabaseAdmin
      .from('pending_trade')
      .select('status, initiator_player_ids, recipient_player_ids')
      .eq('league_id', leagueId)
      .in('status', ['pending', 'accepted'])
      .or(`initiator_manager_id.eq.${managerId},recipient_manager_id.eq.${managerId}`),
  ]);
  if (watchedRes.error) throw watchedRes.error;
  if (tradesRes.error) throw tradesRes.error;
  return {
    watchedIds: (watchedRes.data || []).map((row) => row.player_id),
    trades: tradesRes.data || [],
  };
}

// 依固定順序排列，並把舊鍵 'Minor' 統一成 'NA'
const sortRosterPositions = normalizeRosterPositions;

async function handleGet(request, { params }) {
  try {
    const { leagueId } = await params;
    const userId = await getSessionUserId()

    if (!userId) {
      return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 });
    }

    const [overview, settingsRes, eliminatedRes, archivedRes] = await Promise.all([
      getLeagueOverviewData(supabase, leagueId),
      supabase
        .from('league_settings')
        .select('*')
        .eq('league_id', leagueId)
        .single(),
      supabaseAdmin
        .from('league_playoff_eliminated')
        .select('*')
        .eq('league_id', leagueId)
        .eq('eliminated', true),
      // 已封存的賽季（見 supabase/migrations/20261201）：只保留最後一天的陣容
      supabase.from('archived_leagues').select('league_id').eq('league_id', leagueId).maybeSingle(),
    ]);

    if (settingsRes.error || !settingsRes.data) {
      return NextResponse.json(
        { success: false, error: friendlyError(settingsRes.error, '找不到聯盟設定') },
        { status: 404 }
      );
    }

    const settings = { ...settingsRes.data };
    if (settings.roster_positions) {
      settings.roster_positions = sortRosterPositions(settings.roster_positions);
    }

    // 可用 ?date=YYYY-MM-DD 指定日期（必須落在聯盟賽程範圍內），沒給就用預設
    const { searchParams } = new URL(request.url);
    const slim = searchParams.get('slim') === '1'; // 精簡版：不回傳球員總表與交易紀錄（/roster 頁用不到）
    const requestedDate = searchParams.get('date');
    const scheduleRows = overview.schedule || [];
    const inSchedule = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '')
      && scheduleRows.length > 0
      && requestedDate >= scheduleRows[0].week_start
      && requestedDate <= scheduleRows[scheduleRows.length - 1].week_end;
    const initialSelectedDate = inSchedule ? requestedDate : getInitialDateFromSchedule(overview.schedule);
    const managerId = userId;
    const currentWeek = getCurrentWeekFromSchedule(overview.schedule, initialSelectedDate);

    const [roster, startingStatus, weeklyIp, playersBootstrap, dailyStats, transactionsBootstrap, slimExtras, slimPercentageMap] = await Promise.all([
      getRosterForManager(leagueId, managerId, initialSelectedDate),
      getStartingStatus(initialSelectedDate),
      getWeeklyIp(leagueId, managerId, getTaiwanDateString()), // 每週額度永遠是「台灣今天」所在的那一週
      slim ? Promise.resolve(null) : getPlayersBootstrap(),
      getPlayerRosterAndStats(leagueId, initialSelectedDate),
      slim ? Promise.resolve(null) : getTransactionsBootstrap(leagueId, managerId),
      getWatchedAndTrades(leagueId, managerId),
      slim ? getRosterPercentageMap(supabaseAdmin) : Promise.resolve(null),
    ]);

    // 進行中（pending / accepted）的交易裡的球員會被鎖住，不能放棄。
    // 以前是從交易紀錄表推算，但那張表沒有交易狀態，結果永遠是空的；現在直接看 pending_trade。
    const activeTradePlayerIds = new Set();
    const pendingTradeCount = slimExtras.trades.length;
    slimExtras.trades.forEach((trade) => {
      (trade.initiator_player_ids || []).forEach((id) => activeTradePlayerIds.add(id));
      (trade.recipient_player_ids || []).forEach((id) => activeTradePlayerIds.add(id));
    });

    const batterStatMap = buildPlayerStatMap(dailyStats.battingStats, 'batting', dailyStats.leagueSettings);
    const pitcherStatMap = buildPlayerStatMap(dailyStats.pitchingStats, 'pitching', dailyStats.leagueSettings);

    return NextResponse.json({
      success: true,
      apiIntegrationBeta: true,
      archived: !!archivedRes?.data,
      overview,
      settings,
      initialSelectedDate,
      currentWeek,
      roster,
      rosterPercentageMap: slim ? slimPercentageMap : playersBootstrap.rosterPercentageMap,
      ...(slim ? {} : { players: playersBootstrap.players }),
      startingStatus,
      weeklyIP: weeklyIp.ip,
      weeklyAddCount: weeklyIp.addCount,
      weeklyAddLimit: weeklyIp.weeklyAddLimit,
      weeklyAddWeek: weeklyIp.weeklyAddWeek,
      weeklyWeek: weeklyIp.weekNumber ? { number: weeklyIp.weekNumber, start: weeklyIp.weekStart, end: weeklyIp.weekEnd } : null,
      playerStats: { batter: batterStatMap, pitcher: pitcherStatMap },
      // 精簡版：同一份資料不重複送，前端用 playerStats 當 dailyStatsForTotals
      ...(slim ? {} : { dailyStatsForTotals: { batter: batterStatMap, pitcher: pitcherStatMap } }),
      ...(slim ? {} : { transactions: transactionsBootstrap.transactions, waivers: transactionsBootstrap.waivers }),
      watchedIds: slimExtras.watchedIds,
      activeTradePlayerIds: Array.from(activeTradePlayerIds),
      pendingTradeCount,
      eliminated: eliminatedRes.data || [],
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
