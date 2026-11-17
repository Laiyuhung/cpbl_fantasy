// 球員在聯盟內的排名（依各時間區間的 Z 分數加總）。
// 計算方式與 /api/league/[leagueId]/rankings 完全相同，但一次算完所有時間區間，並在伺服器記憶體快取，
// 球員詳細視窗不用再為了「一個名次」去抓 8 次完整排行榜。
import supabaseAdmin from '@/lib/supabaseAdmin';

export const RANK_TIME_WINDOWS = [
    'Today',
    'Yesterday',
    'Last 7 Days',
    'Last 14 Days',
    'Last 30 Days',
    '2026 Season',
    '2026 Spring Training',
    '2025 Season',
];

// Map League Settings strings to View Columns
const BATTER_STAT_MAP = {
    'Games Played (GP)': 'z_gp',
    'Plate Appearances (PA)': 'z_pa',
    'At Bats (AB)': 'z_ab',
    'Hits (H)': 'z_h',
    'Singles (1B)': 'z_1b',
    'Doubles (2B)': 'z_2b',
    'Triples (3B)': 'z_3b',
    'Home Runs (HR)': 'z_hr',
    'Extra Base Hits (XBH)': 'z_xbh',
    'Total Bases (TB)': 'z_tb',
    'Runs (R)': 'z_r',
    'Runs Batted In (RBI)': 'z_rbi',
    'Strikeouts (K)': 'z_k',
    'Walks (BB)': 'z_bb',
    'Hit By Pitch (HBP)': 'z_hbp',
    'Sacrifice Hits (SH)': 'z_sh',
    'Sacrifice Flies (SF)': 'z_sf',
    'Stolen Bases (SB)': 'z_sb',
    'Caught Stealing (CS)': 'z_cs',
    'Ground Into Double Play (GIDP)': 'z_gidp',
    'Hitting for the Cycle (CYC)': 'z_cyc',
    'Batting Average (AVG)': 'z_avg',
    'On-base Percentage (OBP)': 'z_obp',
    'Slugging Percentage (SLG)': 'z_slg',
    'On-base + Slugging Percentage (OPS)': 'z_ops'
};

const PITCHER_STAT_MAP = {
    'Appearances (APP)': 'z_app',
    'Games Started (GS)': 'z_gs',
    'Relief Appearances (RAPP)': 'z_rapp',
    'Innings Pitched (IP)': 'z_ip',
    'Outs (OUT)': 'z_out',
    'Total Batters Faced (TBF)': 'z_tbf',
    'Pitch Count (PC)': 'z_pc',
    'Wins (W)': 'z_w',
    'Losses (L)': 'z_l',
    'Holds (HLD)': 'z_hld',
    'Saves (SV)': 'z_sv',
    'Saves + Holds (SV+HLD)': 'z_svhld',
    'Relief Wins (RW)': 'z_rw',
    'Relief Losses (RL)': 'z_rl',
    'Hits (H)': 'z_h',
    'Home Runs (HR)': 'z_hr',
    'Strikeouts (K)': 'z_k',
    'Walks (BB)': 'z_bb',
    'Intentional Walks (IBB)': 'z_ibb',
    'Hit Batters (HBP)': 'z_hbp',
    'Runs Allowed (RA)': 'z_ra',
    'Earned Runs (ER)': 'z_er',
    'Quality Starts (QS)': 'z_qs',
    'Complete Games (CG)': 'z_cg',
    'Shutouts (SHO)': 'z_sho',
    'Perfect Games (PG)': 'z_pg',
    'No Hitters (NH)': 'z_nh',
    'Earned Run Average (ERA)': 'z_era',
    '(Walks + Hits)/ Innings Pitched (WHIP)': 'z_whip',
    'Winning Percentage (WIN%)': 'z_win%',
    'Strikeouts per Nine Innings (K/9)': 'z_k/9',
    'Walks Per Nine Innings (BB/9)': 'z_bb/9',
    'Strikeout to Walk Ratio (K/BB)': 'z_k/bb',
    'Hits Per Nine Innings (H/9)': 'z_h/9',
    'On-base Percentage Against (OBPA)': 'z_obpa'
};

const CACHE_TTL_MS = 120 * 1000;
const cache = new Map(); // leagueId -> { at, ranks: { [timeWindow]: { [playerId]: rank } } }
const inflight = new Map();

// PostgREST 單次最多回 1000 筆，分頁抓完
async function fetchAllRows(table, timeWindows) {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        // 連線偶爾會被對方重置（ECONNRESET），失敗就再試一次
        let result = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            result = await supabaseAdmin
                .from(table)
                .select('*')
                .in('time_window', timeWindows)
                .order('player_id', { ascending: true })
                .range(from, from + pageSize - 1);
            if (!result.error) break;
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
        const { data, error } = result;
        if (error) throw new Error(`${table}: ${error.message}`);
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
    }
    return rows;
}

async function computeLeagueRanks(leagueId) {
    const { data: settings, error: settingsError } = await supabaseAdmin
        .from('league_settings')
        .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
        .eq('league_id', leagueId)
        .single();
    if (settingsError || !settings) throw new Error('Settings not found');

    const isH2HPoints = settings.scoring_type === 'Head-to-Head Fantasy Points';
    const batterCats = settings.batter_stat_categories || [];
    const pitcherCats = settings.pitcher_stat_categories || [];

    const batterWeights = {};
    const pitcherWeights = {};
    const [batRows, pitchRows, weightsRes] = await Promise.all([
        fetchAllRows('v_batting_scoring', RANK_TIME_WINDOWS),
        fetchAllRows('v_pitching_scoring', RANK_TIME_WINDOWS),
        isH2HPoints
            ? supabaseAdmin.from('league_stat_category_weights').select('category_type, category_name, weight').eq('league_id', leagueId)
            : Promise.resolve({ data: [] }),
    ]);
    (weightsRes.data || []).forEach((w) => {
        if (w.category_type === 'batter') batterWeights[w.category_name] = Number(w.weight);
        else if (w.category_type === 'pitcher') pitcherWeights[w.category_name] = Number(w.weight);
    });

    const sumZ = (row, cats, statMap, weights) => {
        let total = 0;
        cats.forEach((cat) => {
            const col = statMap[cat];
            if (col && row[col] !== undefined && row[col] !== null) {
                total += Number(row[col]) * (isH2HPoints ? (weights[cat] ?? 1.0) : 1.0);
            }
        });
        return total;
    };

    const ranks = {};
    RANK_TIME_WINDOWS.forEach((tw) => {
        const totals = new Map();
        batRows.filter((r) => r.time_window === tw).forEach((r) => {
            totals.set(r.player_id, (totals.get(r.player_id) || 0) + sumZ(r, batterCats, BATTER_STAT_MAP, batterWeights));
        });
        pitchRows.filter((r) => r.time_window === tw).forEach((r) => {
            totals.set(r.player_id, (totals.get(r.player_id) || 0) + sumZ(r, pitcherCats, PITCHER_STAT_MAP, pitcherWeights));
        });
        const sorted = Array.from(totals.entries())
            .map(([playerId, total]) => [playerId, Number(total.toFixed(2))])
            .sort((a, b) => b[1] - a[1]);
        // 同分並列：名次 = 1 + 分數比他高的人數（舊的排行榜 API 同分時順序是任意的）
        ranks[tw] = {};
        sorted.forEach(([playerId, total], i) => {
            ranks[tw][playerId] = i > 0 && sorted[i - 1][1] === total ? ranks[tw][sorted[i - 1][0]] : i + 1;
        });
    });
    return ranks;
}

/** 回傳 { [timeWindow]: rank | null }。 */
export async function getPlayerRanks(leagueId, playerId) {
    let entry = cache.get(leagueId);
    if (!entry || Date.now() - entry.at > CACHE_TTL_MS) {
        let pending = inflight.get(leagueId);
        if (!pending) {
            pending = computeLeagueRanks(leagueId)
                .then((ranks) => { cache.set(leagueId, { at: Date.now(), ranks }); return ranks; })
                .finally(() => inflight.delete(leagueId));
            inflight.set(leagueId, pending);
        }
        const ranks = await pending;
        entry = { at: Date.now(), ranks };
    }
    const out = {};
    RANK_TIME_WINDOWS.forEach((tw) => { out[tw] = entry.ranks[tw]?.[playerId] ?? null; });
    return out;
}

// ── 單一時間區間的完整排行榜（/api/league/[leagueId]/rankings 用）──────────────
// 與舊版相同的欄位與計算，差別：資料分頁抓完、失敗自動重試、結果在伺服器記憶體快取 2 分鐘，
// 同分的球員名次並列（與球員詳細視窗一致）。
const LIST_TTL_MS = 120 * 1000;
const listCache = new Map(); // `${leagueId}|${timeWindow}` -> { at, rankings }
const listInflight = new Map();
let playerNamesCache = { at: 0, map: null };

async function fetchPagedWindow(table, timeWindow) {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        let result = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            result = await supabaseAdmin
                .from(table)
                .select('*')
                .eq('time_window', timeWindow)
                .order('player_id', { ascending: true })
                .range(from, from + pageSize - 1);
            if (!result.error) break;
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
        if (result.error) throw new Error(`${table}: ${result.error.message}`);
        rows.push(...(result.data || []));
        if (!result.data || result.data.length < pageSize) break;
    }
    return rows;
}

async function getPlayerNames() {
    if (playerNamesCache.map && Date.now() - playerNamesCache.at < 5 * 60 * 1000) return playerNamesCache.map;
    const map = new Map();
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabaseAdmin
            .from('player_list')
            .select('player_id, name, team')
            .order('player_id', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) throw new Error(`player_list: ${error.message}`);
        (data || []).forEach((p) => map.set(p.player_id, p));
        if (!data || data.length < pageSize) break;
    }
    playerNamesCache = { at: Date.now(), map };
    return map;
}

async function computeRankedList(leagueId, timeWindow) {
    const { data: settings, error: settingsError } = await supabaseAdmin
        .from('league_settings')
        .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
        .eq('league_id', leagueId)
        .single();
    if (settingsError || !settings) {
        const err = new Error('Settings not found');
        err.status = 404;
        throw err;
    }
    const isH2HPoints = settings.scoring_type === 'Head-to-Head Fantasy Points';
    const batterCats = settings.batter_stat_categories || [];
    const pitcherCats = settings.pitcher_stat_categories || [];

    const [batRows, pitchRows, names, weightsRes] = await Promise.all([
        fetchPagedWindow('v_batting_scoring', timeWindow),
        fetchPagedWindow('v_pitching_scoring', timeWindow),
        getPlayerNames(),
        isH2HPoints
            ? supabaseAdmin.from('league_stat_category_weights').select('category_type, category_name, weight').eq('league_id', leagueId)
            : Promise.resolve({ data: [] }),
    ]);

    const batterWeights = {};
    const pitcherWeights = {};
    (weightsRes.data || []).forEach((w) => {
        if (w.category_type === 'batter') batterWeights[w.category_name] = Number(w.weight);
        else if (w.category_type === 'pitcher') pitcherWeights[w.category_name] = Number(w.weight);
    });

    const sumZ = (row, cats, statMap, weights) => {
        let total = 0;
        cats.forEach((cat) => {
            const col = statMap[cat];
            if (col && row[col] !== undefined && row[col] !== null) {
                total += Number(row[col]) * (isH2HPoints ? (weights[cat] ?? 1.0) : 1.0);
            }
        });
        return total;
    };

    const byPlayer = new Map();
    batRows.forEach((row) => {
        const batTotal = sumZ(row, batterCats, BATTER_STAT_MAP, batterWeights);
        const cur = byPlayer.get(row.player_id) || { player_id: row.player_id, name: row.player_name, bat_z: 0, pitch_z: 0, total_z: 0 };
        cur.bat_z = batTotal;
        cur.total_z += batTotal;
        byPlayer.set(row.player_id, cur);
    });
    pitchRows.forEach((row) => {
        const pitchTotal = sumZ(row, pitcherCats, PITCHER_STAT_MAP, pitcherWeights);
        const cur = byPlayer.get(row.player_id) || { player_id: row.player_id, name: row.player_name, bat_z: 0, pitch_z: 0, total_z: 0 };
        cur.pitch_z = pitchTotal;
        cur.total_z += pitchTotal;
        byPlayer.set(row.player_id, cur);
    });

    const list = Array.from(byPlayer.values()).map((r) => {
        const details = names.get(r.player_id);
        return {
            ...r,
            name: details?.name || r.name,
            team: details?.team || null,
            bat_z: Number(r.bat_z.toFixed(2)),
            pitch_z: Number(r.pitch_z.toFixed(2)),
            total_z: Number(r.total_z.toFixed(2)),
        };
    });
    list.sort((a, b) => b.total_z - a.total_z);

    let prevTotal = null;
    let prevRank = 0;
    return list.map((item, index) => {
        const rank = index > 0 && item.total_z === prevTotal ? prevRank : index + 1;
        prevTotal = item.total_z;
        prevRank = rank;
        return { rank, ...item };
    });
}

/** [{ rank, player_id, name, team, bat_z, pitch_z, total_z }]，依 total_z 由高到低。 */
export async function getRankedList(leagueId, timeWindow) {
    const key = `${leagueId}|${timeWindow}`;
    const hit = listCache.get(key);
    if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.rankings;
    let pending = listInflight.get(key);
    if (!pending) {
        pending = computeRankedList(leagueId, timeWindow)
            .then((rankings) => { listCache.set(key, { at: Date.now(), rankings }); return rankings; })
            .finally(() => listInflight.delete(key));
        listInflight.set(key, pending);
    }
    return pending;
}
