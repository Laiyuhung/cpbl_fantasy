import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { pagedQuery, inChunks } from '@/lib/server/pagedQuery'

// 玩家積分（issue #484）的資料存取：所有 supabase 的 .from() 都在這裡。回傳 { data, error }，由 service 決定怎麼處理。
// 讀取量：全站每季只有幾千場對戰，用 pagedQuery 分頁讀完（PostgREST 單次最多 1000 列）。
// 寫入只有一個入口 applyReplay（單一資料庫交易，#491）；不再有「先刪、再分批寫回」的多個獨立請求。

const MATCHUP_COLUMNS = 'id, league_id, week_number, week_type, end_date, manager_id_a, manager_id_b, winner_manager_id, is_tie, score_a, score_b, tie_categories_count'
const HISTORY_COLUMNS = 'id, matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, rating_after, games_before, expected, score, k, delta, playoff, scoring_type, result, fingerprint'

/** 結束日在 [fromDate, beforeDate) 的非輪空對戰（是否已定案由 service 判斷） */
export const listMatchups = (fromDate, beforeDate) => pagedQuery(() => supabase
  .from('league_matchups')
  .select(MATCHUP_COLUMNS)
  .gte('end_date', fromDate)
  .lt('end_date', beforeDate)
  .not('manager_id_b', 'is', null)
  .order('end_date', { ascending: true })
  .order('id', { ascending: true }))

export const listScoringTypes = (leagueIds) => inChunks(leagueIds, (chunk) => supabase.from('league_settings').select('league_id, scoring_type').in('league_id', chunk))
export const listTestLeagueIds = () => pagedQuery(() => supabase.from('test_league').select('league_id').order('league_id', { ascending: true }))

/** 自 fromDate（含）起的歷史列，含資料庫的 id（service 用「列數與最大 id」當讀取指紋，交給 applyReplay 在寫入前比對） */
export const listHistory = (fromDate) => pagedQuery(() => supabase
  .from('manager_rating_history')
  .select(HISTORY_COLUMNS)
  .gte('batch_date', fromDate)
  .order('batch_date', { ascending: true })
  .order('matchup_id', { ascending: true })
  .order('manager_id', { ascending: true }))

export const listRatings = () => pagedQuery(() => supabase.from('manager_ratings').select('manager_id, rating, games, last_batch_date').order('manager_id', { ascending: true }))

/**
 * 整批重寫（單一資料庫交易，見 supabase/migrations/20270169_rating_apply_replay.sql）：
 * 自 fromDate 起刪除歷史、寫回 history、更新 upsert（manager_ratings）、移除 remove（玩家 id）。
 * expectedCount／expectedMaxId 是讀取歷史時記下的列數與最大 id；資料庫在鎖內再算一次，不同就回傳 stale（沒有任何改動）。
 * 回傳 { data: { status: 'applied' | 'busy' | 'stale', ... }, error }。fromDate 為 null 表示只更新 manager_ratings。
 */
export const applyReplay = ({ expectedCount, expectedMaxId, fromDate, history, upsert, remove }) => supabase.rpc('rating_apply_replay', {
  p_expected_count: expectedCount,
  p_expected_max_id: expectedMaxId,
  p_from_date: fromDate,
  p_history: history,
  p_upsert: upsert,
  p_remove: remove,
})

/** 排程健康頁用的業務結果（detail 欄由 20270163 新增） */
export const logCronRun = ({ ok, error = null, detail = null }) => supabase.from('cron_business_runs').insert({ jobname: 'rating-settle', ok, error, detail })
