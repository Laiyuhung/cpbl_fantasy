import 'server-only'
// 球員統計彙總（v_batting_summary / v_pitching_summary）與聯盟計分設定的伺服器端快取。
// 同一個時間區間的整張表被很多人、很多次讀取，快取一小段時間就能省掉絕大多數的資料庫往返。
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights, calculateFantasyPoints } from '@/lib/shared/fantasyPoints';
import { friendlyError } from '@/lib/shared/apiError';
import { RANK_TIME_WINDOWS } from '@/lib/server/playerRanks';
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season';

const ROWS_TTL_MS = 60 * 1000;
const SCORING_TTL_MS = 30 * 1000;
const rowsCache = new Map();
const rowsInflight = new Map();
const scoringCache = new Map();
const scoringInflight = new Map();
// 快取上限：超過就刪最舊的（Map 依寫入順序），避免有人換字串把 isolate 的記憶體撐大（#222）
const ROWS_CACHE_MAX = 50;
const SCORING_CACHE_MAX = 200;
function setBounded(map, key, value, max) {
    map.delete(key);
    map.set(key, value);
    while (map.size > max) map.delete(map.keys().next().value);
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadRows(view, timeWindow) {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        let result = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            result = await supabaseAdmin
                .from(view)
                .select('*')
                .eq('time_window', timeWindow)
                .order('player_id', { ascending: true })
                .range(from, from + pageSize - 1);
            if (!result.error) break;
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
        if (result.error) throw new Error(result.error.message);
        rows.push(...(result.data || []));
        if (!result.data || result.data.length < pageSize) break;
    }
    return rows;
}

/** view 的某個時間區間的所有列（快取 60 秒）。 */
export async function getSummaryRows(view, timeWindow) {
    const key = `${view}|${timeWindow}`;
    const hit = rowsCache.get(key);
    if (hit && Date.now() - hit.at < ROWS_TTL_MS) return hit.rows;
    let pending = rowsInflight.get(key);
    if (!pending) {
        pending = loadRows(view, timeWindow)
            .then((rows) => { setBounded(rowsCache, key, { at: Date.now(), rows }, ROWS_CACHE_MAX); return rows; })
            .finally(() => rowsInflight.delete(key));
        rowsInflight.set(key, pending);
    }
    return pending;
}

/** { scoring_type, batter_stat_categories, pitcher_stat_categories, weightRows }（快取 30 秒）。 */
export async function getLeagueScoring(leagueId) {
    const hit = scoringCache.get(leagueId);
    if (hit && Date.now() - hit.at < SCORING_TTL_MS) return hit.value;
    let pending = scoringInflight.get(leagueId);
    if (!pending) {
        pending = (async () => {
            const { data: settings } = await supabaseAdmin
                .from('league_settings')
                .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
                .eq('league_id', leagueId)
                .single();
            let weightRows = [];
            if (settings?.scoring_type === 'Head-to-Head Fantasy Points') {
                const { data } = await supabaseAdmin
                    .from('league_stat_category_weights')
                    .select('category_type, category_name, weight')
                    .eq('league_id', leagueId);
                weightRows = data || [];
            }
            return { settings: settings || null, weightRows };
        })()
            .then((value) => { setBounded(scoringCache, leagueId, { at: Date.now(), value }, SCORING_CACHE_MAX); return value; })
            .finally(() => scoringInflight.delete(leagueId));
        scoringInflight.set(leagueId, pending);
    }
    return pending;
}

const SUMMARY_KINDS = {
    batting: { view: 'v_batting_summary', categoryKey: 'batter_stat_categories', weightKey: 'batter' },
    pitching: { view: 'v_pitching_summary', categoryKey: 'pitcher_stat_categories', weightKey: 'pitcher' },
};

/**
 * 打者／投手統計彙總的共用實作（兩支 API 只差 view 與類別欄位）。
 * 傳 leagueId 且該聯盟是 Fantasy Points 計分時，每列會多一個 fp 欄位。
 * 回傳 stats 陣列；資料庫錯誤會丟出（由呼叫端轉成回應）。
 */
export async function getStatsSummary({ type, timeWindow, leagueId }) {
    const kind = SUMMARY_KINDS[type];
    if (!kind) throw new Error(`未知的統計類型：${type}`);
    let stats = await getSummaryRows(kind.view, timeWindow || DEFAULT_TIME_WINDOW);
    if (leagueId) {
        const { settings, weightRows } = await getLeagueScoring(leagueId);
        if (settings?.scoring_type === FANTASY_POINTS_SCORING_TYPE) {
            const weights = buildCategoryWeights(weightRows)[kind.weightKey];
            const categories = Array.isArray(settings[kind.categoryKey]) ? settings[kind.categoryKey] : [];
            stats = stats.map((row) => ({ ...row, fp: calculateFantasyPoints(row, categories, weights) }));
        }
    }
    return stats;
}

/** 給 route 用：解析網址參數 → getStatsSummary → JSON 回應（格式與原本兩支 API 相同）。 */
export async function statsSummaryResponse(request, type) {
    try {
        const { searchParams } = new URL(request.url);
        // 這兩支 API 不需要登入：time_window 只接受已知的區間、league_id 必須是 uuid，不然每換一個字串就會打一次資料庫、撐大快取（#222）
        const timeWindow = searchParams.get('time_window') || undefined;
        const leagueId = searchParams.get('league_id');
        if (timeWindow !== undefined && !RANK_TIME_WINDOWS.includes(timeWindow)) {
            return NextResponse.json({ success: false, error: '不支援的時間區間' }, { status: 400 });
        }
        if (leagueId && !UUID_RE.test(leagueId)) {
            return NextResponse.json({ success: false, error: '聯盟編號格式不正確' }, { status: 400 });
        }
        const stats = await getStatsSummary({ type, timeWindow, leagueId });
        return NextResponse.json({ success: true, stats });
    } catch (err) {
        console.error('Unexpected error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, '發生未預期的錯誤') }, { status: 500 });
    }
}
