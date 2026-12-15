import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage';
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams';
import { pagedQuery } from '@/lib/server/pagedQuery'
import { viewerSeesTestData, withoutSimSchedule } from '@/lib/server/testData'
import { ApiError } from '@/lib/shared/apiError'
import { taiwanToday } from '@/lib/shared/taiwanDate'

// 結果在伺服器記憶體快取 15 秒（同一時間很多人開球員頁時不用每次都做十幾次資料庫查詢）；
// 新增球員（POST）會立刻清掉快取。
const CACHE_TTL_MS = 15 * 1000;
const cache = new Map(); // availableOnly -> { at, players }
const inflight = new Map();

async function buildPlayers(availableOnly, dateOverride = null, seesTest = false) {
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
  const todayStr = taiwanToday();
  const scheduleDateStr = dateOverride || todayStr;

  // 互不相依的查詢同時送出（原本是一個接一個，再加第二批）
  // seesTest：球員列表是全站性的，模擬賽季的假賽程只有網站管理員看得到（由呼叫端算好，快取要分開存）
  const [
    { data: players, error },
    { data: batterPositions, error: batterError },
    { data: pitcherPositions, error: pitcherError },
    { data: realLifeStatus, error: statusError },
    { data: scheduleData, error: scheduleError },
    rosterPercentageMap,
    teamHistory,
  ] = await Promise.all([
    pagedQuery(playersQuery),
    pagedQuery(() => supabase.from('v_batter_positions').select('player_id, position_list').order('player_id', { ascending: true })),
    pagedQuery(() => supabase.from('v_pitcher_positions').select('player_id, position_list').order('player_id', { ascending: true })),
    pagedQuery(() => supabase.from('real_life_player_status').select('player_id, status').order('player_id', { ascending: true })),
    (() => { const q = supabase.from('cpbl_schedule').select('*').eq('date', scheduleDateStr).eq('major_game', true); return seesTest ? q : withoutSimSchedule(q) })(),
    // 球員持有率（排除 test_league，且排除 pre-draft / drafting now）：共用的 60 秒快取
    getRosterPercentageMap(supabase).catch(() => ({})),
    getTeamHistory(), // 轉隊紀錄（也會先把已到生效日的轉隊換到 player_list.team）
  ]);

  if (error) {
    console.error('Supabase error:', error);
    const failure = new Error('讀取球員失敗');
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

/** 清掉球員列表快取（新增球員後呼叫） */
export function clearPlayersListCache() {
  cache.clear();
}

/**
 * 球員列表（/api/playerslist 與 players-bootstrap 共用）。回傳球員陣列；失敗丟 ApiError(500)。
 *   availableOnly：只要 available；date：YYYY-MM-DD 或 null（台灣今天）；hideTest：true＝連管理員也拿一般玩家看到的版本（不含模擬賽程）
 */
export async function loadPlayersList({ availableOnly = true, date = null, hideTest = false } = {}) {
  try {
    const dateOverride = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : null;
    const seesTest = await viewerSeesTestData(null, { anonymous: hideTest });
    const key = `${availableOnly}|${dateOverride || ''}|${seesTest ? 'test' : 'public'}`; // 快取依檢視者分開，避免管理員看到的假賽程被存起來給一般玩家

    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.players;

    let pending = inflight.get(key);
    if (!pending) {
      pending = buildPlayers(availableOnly, dateOverride, seesTest)
        .then((players) => {
          if (cache.size > 30) cache.clear();
          cache.set(key, { at: Date.now(), players });
          return players;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    return await pending;
  } catch (err) {
    if (err?.isFetchFailure) throw new ApiError(500, '讀取球員失敗');
    console.error('Server error:', err);
    throw new ApiError(500, '伺服器發生錯誤');
  }
}
