import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { testDataFilters } from '@/lib/server/testData'
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams'
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule'
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights, calculateFantasyPoints } from '@/lib/shared/fantasyPoints'
import { era, whip, per9 } from '@/lib/shared/derivedStats'
import { taiwanToday, getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { getStartingStatus } from '@/lib/server/domains/player'
import { overviewDataOr404 } from './service'
import * as repo from './repo'

// 陣容頁一次取回（/api/league/[id]/roster-bootstrap）：聯盟總覽、選定日期的陣容與當日成績、先發、每週額度、
// 關注與進行中的交易；非精簡版另外帶球員總表與整季異動紀錄。呼叫端（route）已確認是成員（或網站管理員）。
// 這支的計算比較長，從 service.js 分出來放；對外一樣只經過 index.js。
// 錯誤：找不到聯盟 404；其他資料庫錯誤原樣丟出（withApi 轉成中文 500，與原本 route 相同）。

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

async function getRosterForManager(leagueId, managerId, gameDate, filters) {
  const { data: rosterData, error: rosterError } = await repo.listRosterWithPlayers(leagueId, managerId, gameDate);

  if (rosterError) throw rosterError;

  // 只查這個陣容裡的球員（原本是整張表全抓，再自己挑）
  const rosterPlayerIds = Array.from(new Set((rosterData || []).map((item) => item.player_id).filter(Boolean)));
  const emptyRows = Promise.resolve({ data: [] });
  const [positionMap, realLifeStatus, scheduleData] = await Promise.all([
    repo.positionMap(rosterPlayerIds),
    rosterPlayerIds.length ? repo.listRealLifeStatusIn(rosterPlayerIds) : emptyRows,
    repo.listMajorGamesOn(gameDate, filters),
  ]);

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

async function getWeeklyIp(leagueId, managerId, date, settings) {
  // 聯盟設定由呼叫端傳入（handler 已經查過一次，不再重查）
  const acq = await repo.acquisitionWindow({
    leagueId, date, maxAcquisitionsPerWeek: settings?.max_acquisitions_per_week,
  });
  const weekData = acq.week;

  if (!weekData) {
    return { ip: 0, weekNumber: null, addCount: 0, weeklyAddLimit: null, weeklyAddWeek: '' };
  }

  // 週 IP、本週 Add 次數：兩個查詢同時進行
  const [statsRes, counted] = await Promise.all([
    repo.findWeeklyPitcherIp(leagueId, managerId, weekData.week_number),
    repo.countManagerAcquisitions({ leagueId, managerIds: [managerId], window: acq.window }),
  ]);

  return {
    ip: statsRes.data?.p_ip ?? 0,
    weekNumber: weekData.week_number,
    addCount: counted.counts[String(managerId)] || 0,
    weeklyAddLimit: acq.limit === Infinity ? null : acq.limit,
    weeklyAddWeek: acq.range,
    weekStart: weekData.week_start,
    weekEnd: weekData.week_end,
  };
}

async function getPlayerRosterAndStats(leagueId, gameDate, f, leagueSettings) {
  const [batterStatsRes, pitcherStatsRes] = await Promise.all([
    repo.listMajorDailyStats('batting_stats', gameDate, f),
    repo.listMajorDailyStats('pitching_stats', gameDate, f),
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

  Object.values(pitchingMap).forEach((p) => {
    p.ip = `${Math.floor(p.out / 3)}.${p.out % 3}`;
    p.era = era(p.er, p.out, { noDenominator: 'zero' });
    p.whip = whip(p.bb, p.h, p.out, { noDenominator: 'zero' });
    p['win%'] = (p.w + p.l) > 0 ? Number((p.w / (p.w + p.l)).toFixed(3)) : 0;
    p['k/9'] = per9(p.k, p.out, { noDenominator: 'zero' });
    p['bb/9'] = per9(p.bb, p.out, { noDenominator: 'zero' });
    p['k/bb'] = p.bb > 0 ? Number((p.k / p.bb).toFixed(2)) : Number(p.k.toFixed(2));
    p['h/9'] = per9(p.h, p.out, { noDenominator: 'zero' });
    p.obpa = p.tbf > 0 ? Number(((p.h + p.bb + p.hbp) / p.tbf).toFixed(3)) : 0;
  });

  let categoryWeights = { batter: {}, pitcher: {} };
  if (leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE) {
    const { data: weightRows, error: weightError } = await repo.listAllCategoryWeights(leagueId);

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

async function loadPlayersTable() {
  // 球員總表的其他欄位（球員、真實狀態）查不到都是降級成空的；守位也照舊降級（lenient），不讓整頁失敗
  const [playersRes, positionMap, realStatusRes, rosterPercentageMap] = await Promise.all([
    repo.listAllPlayers(),
    repo.allPositionMapLenient(),
    repo.listAllRealLifeStatus(),
    repo.rosterPercentageMap(),
  ]);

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
    repo.listTransactions(leagueId),
    repo.listProcessedWaivers(leagueId, taiwanToday()),
    repo.listMemberNicknamesAll(leagueId),
    repo.listWatchedIds(leagueId, managerId),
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
    const [playersRes, posMap] = await Promise.all([
      repo.listPlayerBasics(ids),
      repo.positionMap(ids),
    ]);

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
    repo.listWatchedIds(leagueId, managerId),
    repo.listMyActiveTrades(leagueId, managerId),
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

export async function getRosterBootstrap(leagueId, userId, { slim = false, date = null } = {}) {
  const [overview, eliminatedRes, archivedRes, filters] = await Promise.all([
    overviewDataOr404(leagueId),
    repo.listEliminated(leagueId),
    repo.findArchived(leagueId), // 已封存的賽季：只保留最後一天的陣容
    testDataFilters(leagueId), // 整個請求只算一次，傳給各個 helper
  ]);

  // overview.league 就是 league_settings 整列（再加 is_finalized），直接沿用，不再重查一次
  if (!overview?.league) throw new ApiError(404, friendlyError(null, '找不到聯盟設定'));
  const { is_finalized: _isFinalized, ...leagueRow } = overview.league;
  const settings = { ...leagueRow };
  if (settings.roster_positions) {
    settings.roster_positions = sortRosterPositions(settings.roster_positions);
  }

  // 可用 date=YYYY-MM-DD 指定日期（必須落在聯盟賽程範圍內），沒給就用預設
  // slim：精簡版，不回傳球員總表與交易紀錄（/roster 頁用不到）
  const requestedDate = date;
  const scheduleRows = overview.schedule || [];
  const inSchedule = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '')
    && scheduleRows.length > 0
    && requestedDate >= scheduleRows[0].week_start
    && requestedDate <= scheduleRows[scheduleRows.length - 1].week_end;
  const initialSelectedDate = inSchedule ? requestedDate : getInitialDateFromSchedule(overview.schedule);
  const managerId = userId;
  const currentWeek = getCurrentWeekFromSchedule(overview.schedule, initialSelectedDate);

  const [roster, startingStatus, weeklyIp, playersBootstrap, dailyStats, transactionsBootstrap, slimExtras, slimPercentageMap] = await Promise.all([
    getRosterForManager(leagueId, managerId, initialSelectedDate, filters),
    getStartingStatus(initialSelectedDate),
    getWeeklyIp(leagueId, managerId, getTaiwanDateString(), settings), // 每週額度永遠是「台灣今天」所在的那一週
    slim ? Promise.resolve(null) : loadPlayersTable(),
    getPlayerRosterAndStats(leagueId, initialSelectedDate, filters, settings),
    slim ? Promise.resolve(null) : getTransactionsBootstrap(leagueId, managerId),
    getWatchedAndTrades(leagueId, managerId),
    slim ? repo.rosterPercentageMap() : Promise.resolve(null),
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

  return {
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
  };
}

