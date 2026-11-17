// 球員統計彙總（v_batting_summary / v_pitching_summary）與聯盟計分設定的伺服器端快取。
// 同一個時間區間的整張表被很多人、很多次讀取，快取一小段時間就能省掉絕大多數的資料庫往返。
import supabaseAdmin from '@/lib/supabaseAdmin';

const ROWS_TTL_MS = 60 * 1000;
const SCORING_TTL_MS = 30 * 1000;
const rowsCache = new Map();
const rowsInflight = new Map();
const scoringCache = new Map();
const scoringInflight = new Map();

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
            .then((rows) => { rowsCache.set(key, { at: Date.now(), rows }); return rows; })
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
            .then((value) => { scoringCache.set(leagueId, { at: Date.now(), value }); return value; })
            .finally(() => scoringInflight.delete(leagueId));
        scoringInflight.set(leagueId, pending);
    }
    return pending;
}
