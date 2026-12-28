import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { pagedQuery, inChunks } from '@/lib/server/pagedQuery'

// 玩家積分（issue #484）的資料存取：所有 supabase 的 .from() 都在這裡。回傳 { data, error }，由 service 決定怎麼處理。
// 讀取量：全站每季只有幾千場對戰，用 pagedQuery 分頁讀完（PostgREST 單次最多 1000 列）。

const CHUNK = 500
const MATCHUP_COLUMNS = 'id, league_id, week_number, week_type, end_date, manager_id_a, manager_id_b, winner_manager_id, is_tie, score_a, score_b, tie_categories_count'
const HISTORY_COLUMNS = 'matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, rating_after, games_before, expected, score, k, delta, playoff, scoring_type, result, fingerprint'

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

export const listHistory = (fromDate) => pagedQuery(() => supabase
  .from('manager_rating_history')
  .select(HISTORY_COLUMNS)
  .gte('batch_date', fromDate)
  .order('batch_date', { ascending: true })
  .order('matchup_id', { ascending: true })
  .order('manager_id', { ascending: true }))

export const listRatings = () => pagedQuery(() => supabase.from('manager_ratings').select('manager_id, rating, games, last_batch_date').order('manager_id', { ascending: true }))

/** 把 fromDate（含）之後的歷史列整批刪掉（重放之後再寫回） */
export const deleteHistoryFrom = (fromDate) => supabase.from('manager_rating_history').delete().gte('batch_date', fromDate)

export async function upsertHistory(rows) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from('manager_rating_history').upsert(rows.slice(i, i + CHUNK), { onConflict: 'matchup_id,manager_id' })
    if (error) return { error }
  }
  return { error: null }
}

export async function upsertRatings(rows) {
  const stamped = rows.map((r) => ({ ...r, updated_at: new Date().toISOString() }))
  for (let i = 0; i < stamped.length; i += CHUNK) {
    const { error } = await supabase.from('manager_ratings').upsert(stamped.slice(i, i + CHUNK), { onConflict: 'manager_id' })
    if (error) return { error }
  }
  return { error: null }
}

export async function deleteRatings(managerIds) {
  for (let i = 0; i < managerIds.length; i += 100) {
    const { error } = await supabase.from('manager_ratings').delete().in('manager_id', managerIds.slice(i, i + 100))
    if (error) return { error }
  }
  return { error: null }
}

/** 排程健康頁用的業務結果（detail 欄由 20270163 新增） */
export const logCronRun = ({ ok, error = null, detail = null }) => supabase.from('cron_business_runs').insert({ jobname: 'rating-settle', ok, error, detail })
