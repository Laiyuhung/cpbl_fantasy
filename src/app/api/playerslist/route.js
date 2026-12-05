import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/auth';
import supabase from '@/lib/supabaseServer'
import { buildRosterPercentageMap } from '@/lib/rosterPercentage';
import { getTeamHistory, teamOn } from '@/lib/playerTeams';
import { pagedQuery } from '@/lib/pagedQuery'

// 結果在伺服器記憶體快取 15 秒（同一時間很多人開球員頁時不用每次都做十幾次資料庫查詢）；
// 新增球員（POST）會立刻清掉快取。
const CACHE_TTL_MS = 15 * 1000;
const cache = new Map(); // availableOnly -> { at, players }
const inflight = new Map();

async function buildPlayers(availableOnly, dateOverride = null) {
  const playersQuery = () => {
    let q = supabase
      .from('player_list')
      .select('*')
      .order('add_date', { ascending: false })
      .order('player_id', { ascending: true });
    if (availableOnly) q = q.eq('available', true);
    return q;
  };

  // 賽程日期：預設台灣今天；管理端可以指定某一天（?date=）
  const now = new Date();
  const nowTaiwan = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
  const todayStr = `${nowTaiwan.getFullYear()}-${String(nowTaiwan.getMonth() + 1).padStart(2, '0')}-${String(nowTaiwan.getDate()).padStart(2, '0')}`;
  const scheduleDateStr = dateOverride || todayStr;

  // 互不相依的查詢同時送出（原本是一個接一個，再加第二批）
  const [
    { data: players, error },
    { data: batterPositions, error: batterError },
    { data: pitcherPositions, error: pitcherError },
    { data: realLifeStatus, error: statusError },
    { data: scheduleData, error: scheduleError },
    rosterRes,
    leagueRes,
    testLeagueRes,
    leagueStatusRes,
    teamHistory,
  ] = await Promise.all([
    pagedQuery(playersQuery),
    pagedQuery(() => supabase.from('v_batter_positions').select('player_id, position_list').order('player_id', { ascending: true })),
    pagedQuery(() => supabase.from('v_pitcher_positions').select('player_id, position_list').order('player_id', { ascending: true })),
    pagedQuery(() => supabase.from('real_life_player_status').select('player_id, status').order('player_id', { ascending: true })),
    supabase.from('cpbl_schedule_2026').select('*').eq('date', scheduleDateStr).eq('major_game', true),
    // 計算球員持有率（排除 test_league，且排除 pre-draft / drafting now）
    pagedQuery(() => supabase.from('league_player_ownership').select('player_id, league_id').ilike('status', 'on team').order('id', { ascending: true })),
    supabase.from('league_settings').select('league_id'),
    supabase.from('test_league').select('league_id'),
    supabase.from('league_statuses').select('league_id, status'),
    getTeamHistory(), // 轉隊紀錄（也會先把已到生效日的轉隊換到 player_list.team）
  ]);

  if (error) {
    console.error('Supabase error:', error);
    const failure = new Error('Failed to fetch players');
    failure.details = error.message;
    failure.isFetchFailure = true;
    throw failure;
  }
  if (batterError) console.error('Error fetching batter positions:', batterError);
  if (pitcherError) console.error('Error fetching pitcher positions:', pitcherError);
  if (statusError) console.error('Error fetching real life status:', statusError);
  if (scheduleError) console.error('Error fetching schedule:', scheduleError);

  // 建立位置對照表
  const positionMap = {};
  (batterPositions || []).forEach(bp => { positionMap[bp.player_id] = bp.position_list; });
  (pitcherPositions || []).forEach(pp => { positionMap[pp.player_id] = pp.position_list; });

  // 建立狀態對照表
  const statusMap = {};
  (realLifeStatus || []).forEach(s => { statusMap[s.player_id] = s.status; });

  const normalizeTeamKey = (team) => String(team || '').trim().toLowerCase();
  const gameMap = {};
  (scheduleData || []).forEach(game => {
    const homeKey = normalizeTeamKey(game.home);
    const awayKey = normalizeTeamKey(game.away);
    if (homeKey) {
      gameMap[homeKey] = { opponent: game.away, is_home: true, time: game.time, away_team_score: game.away_team_score, home_team_score: game.home_team_score, is_postponed: game.is_postponed };
    }
    if (awayKey) {
      gameMap[awayKey] = { opponent: game.home, is_home: false, time: game.time, away_team_score: game.away_team_score, home_team_score: game.home_team_score, is_postponed: game.is_postponed };
    }
  });

  const rosterPercentageMap = buildRosterPercentageMap({
    rosterRows: rosterRes.data || [],
    leagueRows: leagueRes.data || [],
    statusRows: leagueStatusRes.data || [],
    testLeagueRows: testLeagueRes.data || [],
  });

  // 將位置資料、真實狀態和賽程資料加入球員資料
  return (players || []).map(player => {
    // 球員「那一天」所屬的球隊（有轉隊的球員，生效日前後各用各的球隊）
    const team = teamOn(teamHistory, player.player_id, scheduleDateStr, player.team ?? player.Team);
    return {
      ...player,
      team,
      position_list: positionMap[player.player_id] || null,
      real_life_status: statusMap[player.player_id] || 'UNREGISTERED', // 預設
      game_info: gameMap[normalizeTeamKey(team)] || null,
      roster_percentage: rosterPercentageMap[player.player_id] ?? 0
    };
  });
}

// GET - 獲取球員列表
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const availableOnly = searchParams.get('available') !== 'false';

    // ?date=YYYY-MM-DD：回傳「那一天」的球隊與賽事資訊（管理端登錄過去的每日數據、先發名單用）。不帶就是台灣今天。
    const dateParam = searchParams.get('date');
    const dateOverride = /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') ? dateParam : null;
    const key = `${availableOnly}|${dateOverride || ''}`;

    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return NextResponse.json({ success: true, players: hit.players });
    }

    let pending = inflight.get(key);
    if (!pending) {
      pending = buildPlayers(availableOnly, dateOverride)
        .then((players) => {
          if (cache.size > 30) cache.clear();
          cache.set(key, { at: Date.now(), players });
          return players;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    const players = await pending;

    return NextResponse.json({
      success: true,
      players,
    });
  } catch (err) {
    if (err?.isFetchFailure) {
      return NextResponse.json(
        { success: false, error: 'Failed to fetch players', details: err.details },
        { status: 500 }
      );
    }
    console.error('Server error:', err);
    return NextResponse.json(
      { success: false, error: 'Server error', details: err.message },
      { status: 500 }
    );
  }
}

// 新增球員 API
export async function POST(req) {
  const { errorResponse: authError } = await requireSiteAdmin()
  if (authError) return authError

  try {
    const body = await req.json()
    const { Name, Team, 原名, pitch_side, identity, B_or_P, Available, add_date } = body
    if (!Name || !B_or_P) {
      return NextResponse.json({ error: 'Name 與 B_or_P 為必填' }, { status: 400 })
    }

    // 取得目前最大 Player_no
    const { data: maxData, error: maxErr } = await supabase
      .from('playerslist')
      .select('Player_no')
      .order('Player_no', { ascending: false })
      .limit(1)
      .single()
    if (maxErr) throw new Error('查詢 Player_no 失敗: ' + maxErr.message)
    const nextPlayerNo = (maxData?.Player_no || 0) + 1

    // 新增球員
    const { error: insertErr } = await supabase.from('playerslist').insert([
      {
        Player_no: nextPlayerNo,
        Name,
        Team: Team || null,
        原名: 原名 || null,
        pitch_side: pitch_side || null,
        identity: identity || null,
        B_or_P,
        Available: Available ?? 'V', // 預設 V
        add_date: add_date || new Date().toISOString().slice(0, 10)
      }
    ])
    if (insertErr) throw new Error('新增球員失敗: ' + insertErr.message)
    cache.clear()

    return NextResponse.json({ success: true, Player_no: nextPlayerNo })
  } catch (err) {
    return NextResponse.json({ error: err.message || String(err) }, { status: 500 })
  }
}
