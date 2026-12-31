import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { pagedQuery, inChunks } from '@/lib/server/pagedQuery'
import { WEEKLY_STAT_COLUMNS, RATING_WEEK_TYPES } from '@/lib/shared/ratingInputs'

// 玩家積分（issue #484）的資料存取：所有 supabase 的 .from() 都在這裡。回傳 { data, error }，由 service 決定怎麼處理。
// 讀取量：全站每季只有幾千場對戰，用 pagedQuery 分頁讀完（PostgREST 單次最多 1000 列）。
// 寫入只有一個入口 applyReplay（單一資料庫交易，#491）；不再有「先刪、再分批寫回」的多個獨立請求。

const MATCHUP_COLUMNS = 'id, league_id, week_number, week_type, end_date, manager_id_a, manager_id_b, winner_manager_id, is_tie, score_a, score_b, tie_categories_count'
// lsi_multiplier、anchor_pull 由 20270170 新增：必須先套用那支 migration 再開啟 rating_enabled（開關關閉時網站什麼都不讀）
const HISTORY_COLUMNS = 'id, matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, rating_after, games_before, expected, score, k, delta, playoff, scoring_type, result, fingerprint, lsi_multiplier, anchor_pull'

/** 結束日在 [fromDate, beforeDate) 的非輪空對戰（是否已定案由 service 判斷） */
export const listMatchups = (fromDate, beforeDate) => pagedQuery(() => supabase
  .from('league_matchups')
  .select(MATCHUP_COLUMNS)
  .gte('end_date', fromDate)
  .lt('end_date', beforeDate)
  .not('manager_id_b', 'is', null)
  .order('end_date', { ascending: true })
  .order('id', { ascending: true }))

// 所有聯盟的計分方式與先發名額設定（全站約幾十到一兩百個聯盟，一次讀完；roster_positions 用來算先發名額）
export const listLeagueSettings = () => pagedQuery(() => supabase.from('league_settings').select('league_id, scoring_type, roster_positions').order('league_id', { ascending: true }))

/**
 * 實力分用的資料（#484 PR 4b-2）。只在開關開啟、而且有可結算的對戰時才會讀：
 *   · v_weekly_manager_stats：週起始日 ≥ fromWeekStart、而且是有對戰的週（week_type 為 regular_season 或 playoffs，#501：
 *     preparation／makeup 週沒有被 #488 驗證過，刻意不納入）的每週球隊成績（只選標準類別與活躍判定需要的欄位）。
 *     全站每季約 7 千列（2026 賽季實測 6934 列、一次讀取約 0.9 秒），每頁 1000 列；排序鍵 (week_start, league_id, manager_id) 唯一。
 *     測試聯盟由 service 排除（view 不好在查詢裡帶 not-in）。
 *   · league_members：目前所有聯盟成員（聯盟隊數與 LSI 的成員名單），全站約一兩千列。
 */
export const listWeeklyStats = (fromWeekStart) => pagedQuery(() => supabase
  .from('v_weekly_manager_stats')
  .select(WEEKLY_STAT_COLUMNS.join(', '))
  .gte('week_start', fromWeekStart)
  .in('week_type', [...RATING_WEEK_TYPES])
  .order('week_start', { ascending: true })
  .order('league_id', { ascending: true })
  .order('manager_id', { ascending: true }))
export const listLeagueMembers = () => pagedQuery(() => supabase.from('league_members').select('league_id, manager_id').order('league_id', { ascending: true }).order('manager_id', { ascending: true }))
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

// ── 聯盟內積分排行（#484 PR 6）：只讀一個聯盟的成員，一次查完，不是 N+1 ──
/** 一個聯盟的成員（聯盟內暱稱；不選 email 與帳號名稱） */
export const listLeagueMembersBasic = (leagueId) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).order('manager_id', { ascending: true })
/** 這些玩家目前的戰績分（沒有列的玩家就是新帳號，由 service 補預設） */
export const listRatingsFor = (managerIds) => inChunks(managerIds, (chunk) => supabase
  .from('manager_ratings').select('manager_id, rating, games, last_batch_date').in('manager_id', chunk))
/** 這些玩家自 fromDate（含）起的歷史（只選算「最近一個結算日變動」需要的欄位），一個聯盟最多十來人、一季不到幾百列 */
export const listHistoryDeltasFor = (managerIds, fromDate) => inChunks(managerIds, (chunk) => pagedQuery(() => supabase
  .from('manager_rating_history')
  .select('manager_id, batch_date, delta, anchor_pull')
  .in('manager_id', chunk)
  .gte('batch_date', fromDate)
  .order('batch_date', { ascending: true })
  .order('id', { ascending: true })))

// ── 全站積分排行（#484 PR 7）：一次查完整個榜單需要的資料，不是 N+1 ──
/** 完成 minGames 場以上的玩家目前的戰績分（約數百列，用 pagedQuery 分頁讀完；排序鍵 manager_id 唯一） */
export const listEligibleRatings = (minGames) => pagedQuery(() => supabase
  .from('manager_ratings')
  .select('manager_id, rating, games, last_batch_date')
  .gte('games', minGames)
  .order('manager_id', { ascending: true }))
/** 自己的戰績分列（定位期或還沒有資料時不在上面的榜單裡；沒有列＝新帳號） */
export const findRatingFor = (managerId) => supabase
  .from('manager_ratings').select('manager_id, rating, games, last_batch_date').eq('manager_id', managerId).maybeSingle()
/** 選擇不在排行榜顯示的玩家（只選 id，約一兩個人到幾十個）。欄位由 20270175 新增：還沒套用時回傳「欄位不存在」的錯誤，由 service 容錯 */
export const listHiddenManagerIds = () => pagedQuery(() => supabase
  .from('managers').select('manager_id').eq('hide_from_leaderboard', true).order('manager_id', { ascending: true }))
/** 榜單這一頁的玩家名稱。只選 manager_id 與 name（顯示用的帳號名稱）：絕不選 email、密碼、token 等欄位 */
export const listManagerNames = (managerIds) => inChunks(managerIds, (chunk) => supabase
  .from('managers').select('manager_id, name').in('manager_id', chunk))
/** 自己的「不在排行榜顯示」設定（20270175 之前沒有這個欄位） */
export const findHideFlag = (managerId) => supabase
  .from('managers').select('hide_from_leaderboard').eq('manager_id', managerId).maybeSingle()
export const updateHideFlag = (managerId, hide) => supabase
  .from('managers').update({ hide_from_leaderboard: hide }).eq('manager_id', managerId)

// ── 個人積分頁（#484 PR 8）：只讀「自己的」歷史（一季約幾十列），再補最近幾天用到的聯盟名稱與暱稱 ──
/** 自己自 fromDate（含）起的歷史（由舊到新；排序鍵 id 唯一，分頁穩定） */
export const listHistoryOf = (managerId, fromDate) => pagedQuery(() => supabase
  .from('manager_rating_history')
  .select('id, matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, games_before, delta, anchor_pull, playoff, result')
  .eq('manager_id', managerId)
  .gte('batch_date', fromDate)
  .order('batch_date', { ascending: true })
  .order('id', { ascending: true }))
/** 聯盟名稱 */
export const listLeagueNames = (leagueIds) => inChunks(leagueIds, (chunk) => supabase
  .from('league_settings').select('league_id, league_name').in('league_id', chunk))
/** 這些聯盟裡指定玩家的聯盟內暱稱（只選 league_id、manager_id、nickname；不選 email 與帳號名稱） */
export const listNicknamesIn = (leagueIds, managerIds) => inChunks(leagueIds, (chunk) => pagedQuery(() => supabase
  .from('league_members').select('league_id, manager_id, nickname').in('league_id', chunk).in('manager_id', managerIds)
  .order('league_id', { ascending: true }).order('manager_id', { ascending: true })))

/** 一次寫入多筆通知（資料庫 notify_many：總開關、個人偏好、dedupe 都在裡面；回傳實際新增的筆數） */
export const notifyMany = (rows) => supabase.rpc('notify_many', { p_rows: rows })
