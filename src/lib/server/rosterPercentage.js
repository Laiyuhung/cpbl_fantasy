import 'server-only'
import { pagedQuery } from '@/lib/server/pagedQuery';
// 持有率要掃全站所有聯盟的持有紀錄（數千筆），但數字變動很慢，
// 所以算一次後在伺服器記憶體裡留 60 秒，期間的請求直接共用。
const CACHE_TTL_MS = 60 * 1000;
const FAILURE_TTL_MS = 10 * 1000; // 函式失敗時，短暫沿用上一次的結果（或空），不要每個請求都重打資料庫
let cachedMap = null; // { map, expiresAt }
let inFlight = null;

// 資料庫函式不存在：PostgREST 回 PGRST202，Postgres 直接回 42883
const isMissingFunction = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883');

/**
 * 取得 { player_id: 持有率百分比 }。60 秒內重複呼叫不會再查資料庫；
 * 同時進來的多個請求也只會查一次。數字最多延遲 60 秒反映最新狀況。
 */
export async function getRosterPercentageMap(supabase) {
  if (cachedMap && cachedMap.expiresAt > Date.now()) {
    return cachedMap.map;
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    // 優先用資料庫函式 get_roster_percentages()（issue #34）：一次查詢、只回傳數百列。
    const rpc = await supabase.rpc('get_roster_percentages');
    if (!rpc.error && Array.isArray(rpc.data)) {
      const map = {};
      rpc.data.forEach((row) => {
        map[row.player_id] = row.pct;
      });
      cachedMap = { map, expiresAt: Date.now() + CACHE_TTL_MS };
      return map;
    }

    // 只有「函式不存在」（PostgREST PGRST202／Postgres 42883）才退回舊的全量讀取；
    // 其他錯誤（逾時、資料庫忙）不能改跑最重的查詢把負載放大（#223）：回傳上一次的結果（有的話）或 {}，並短暫記住失敗 10 秒。
    if (!isMissingFunction(rpc.error)) {
      console.error('[rosterPercentage] get_roster_percentages 失敗：', rpc.error?.message || rpc.error);
      const map = cachedMap?.map || {};
      cachedMap = { map, expiresAt: Date.now() + FAILURE_TTL_MS };
      return map;
    }

    const [rosterRes, leagueRes, testLeagueRes, statusRes] = await Promise.all([
      pagedQuery(() => supabase.from('league_player_ownership').select('player_id, league_id').ilike('status', 'on team').order('id', { ascending: true })),
      supabase.from('league_settings').select('league_id'),
      supabase.from('test_league').select('league_id'),
      supabase.from('league_statuses').select('league_id, status'),
    ]);

    const map = buildRosterPercentageMap({
      rosterRows: rosterRes.data || [],
      leagueRows: leagueRes.data || [],
      statusRows: statusRes.data || [],
      testLeagueRows: testLeagueRes.data || [],
    });

    // 查詢失敗時不要把空結果快取起來
    if (!rosterRes.error && !leagueRes.error && !testLeagueRes.error && !statusRes.error) {
      cachedMap = { map, expiresAt: Date.now() + CACHE_TTL_MS };
    }
    return map;
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

export function buildRosterPercentageMap({ rosterRows = [], leagueRows = [], statusRows = [], testLeagueRows = [] } = {}) {
  const testLeagueIds = new Set((testLeagueRows || []).map((row) => row.league_id));
  const activeLeagueIds = new Set(
    (statusRows || [])
      .filter((row) => row.status !== 'pre-draft' && row.status !== 'drafting now')
      .map((row) => row.league_id)
  );

  const totalLeagues = (leagueRows || []).filter(
    (row) => !testLeagueIds.has(row.league_id) && activeLeagueIds.has(row.league_id)
  ).length;

  const rosterPercentageMap = {};
  if (!Array.isArray(rosterRows) || totalLeagues <= 0) {
    return rosterPercentageMap;
  }

  const playerLeagueMap = {};
  rosterRows.forEach((row) => {
    if (testLeagueIds.has(row.league_id)) return;
    if (!playerLeagueMap[row.player_id]) playerLeagueMap[row.player_id] = new Set();
    playerLeagueMap[row.player_id].add(row.league_id);
  });

  Object.entries(playerLeagueMap).forEach(([playerId, leagues]) => {
    rosterPercentageMap[playerId] = Math.round((leagues.size / totalLeagues) * 100);
  });

  return rosterPercentageMap;
}