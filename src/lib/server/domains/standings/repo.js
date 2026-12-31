import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { loadCategoryWeights } from '@/lib/server/leagueScoring'

// 排名、季後賽、對戰紀錄、隊伍鎖定的資料表／函式操作。回傳 { data, error }，由 service 決定怎麼處理錯誤。

export const listStandings = (leagueId) => supabase.from('v_league_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
export const listLiveStandings = (leagueId) => supabase.from('v_live_league_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
export const listWaiverPriority = (leagueId) => supabase.from('waiver_priority').select('manager_id, rank').eq('league_id', leagueId)
export const listFinalStandings = (leagueId) => supabase.from('league_final_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
export const deleteFinalStandings = (leagueId) => supabase.from('league_final_standings').delete().eq('league_id', leagueId)
export const insertFinalStandings = (rows) => supabase.from('league_final_standings').insert(rows).select()
export const listMatchupsByIds = (leagueId, ids) => supabase.from('league_matchups').select('*').eq('league_id', leagueId).in('id', ids)
export const playoffPlan = (leagueId) => supabase.rpc('playoff_plan', { p_league: leagueId })

// ── 對戰紀錄（record-book）──
export const findRecordBookSettings = (leagueId) => supabase.from('league_settings')
  .select('league_name, scoring_type, batter_stat_categories, pitcher_stat_categories, min_innings_pitched_per_week').eq('league_id', leagueId).single()
export const listScheduleWeeks = (leagueId) => supabase.from('league_schedule')
  .select('week_number, week_start, week_end, week_type, week_label, id').eq('league_id', leagueId).order('week_number', { ascending: true })
export const listMembersWithNames = (leagueId) => supabase.from('league_members').select('manager_id, nickname, managers (name)').eq('league_id', leagueId)
export const listMatchupsInWeeks = (leagueId, weekNumbers) => supabase.from('league_matchups').select('*').eq('league_id', leagueId).in('week_number', weekNumbers).order('week_number', { ascending: true })
export const listWeeklyManagerStats = (leagueId, weekNumbers) => supabase.from('v_weekly_manager_stats').select('*').eq('league_id', leagueId)
  .in('week_number', weekNumbers).order('week_number', { ascending: true }).order('manager_id', { ascending: true })

// ── 鎖定隊伍 ──
export const findLeagueStatus = (leagueId) => supabase.from('league_statuses').select('status').eq('league_id', leagueId).single()
// 確認偶數人數、寫入鎖定紀錄由資料庫函式在同一個交易完成，並和「加入／退出聯盟」共用同一把聯盟鎖（#209）
export const finalizeTeamsRpc = (leagueId, managerId) => supabase.rpc('finalize_league_teams', { p_league_id: leagueId, p_manager_id: managerId })
// 解除鎖定（#503 P2，20270178）：資料庫在 league_join 鎖內重查「沒有籤表」才刪鎖定紀錄
export const unfinalizeTeamsRpc = (leagueId, managerId) => supabase.rpc('unfinalize_league_teams', { p_league_id: leagueId, p_actor: managerId })
// 以下兩個只給 migration 還沒套用時的退回路徑用
export const countDraftPicks = (leagueId) => supabase.from('draft_picks').select('pick_id', { count: 'exact', head: true }).eq('league_id', leagueId)
export const deleteFinalized = (leagueId) => supabase.from('league_finalized_status').delete().eq('league_id', leagueId)

// ── 淘汰鎖定（原 lib/server/checkEliminated.js）──
export const findLockEliminatedSetting = (leagueId) => supabase.from('league_settings').select('lock_eliminated_teams').eq('league_id', leagueId).single()
export const findEliminatedRecord = (leagueId, managerId) => supabase.from('league_playoff_eliminated').select('*')
  .eq('league_id', leagueId).eq('manager_id', managerId).eq('eliminated', true).maybeSingle()

// ── 確定晉級季後賽（原 lib/server/clinchedPlayoffs.js）──
export const findClinchSettings = (leagueId) => supabase.from('league_settings')
  .select('playoffs, scoring_type, batter_stat_categories, pitcher_stat_categories').eq('league_id', leagueId).maybeSingle()
export const findLeagueStatusMaybe = (leagueId) => supabase.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle()
export const listRegularSeasonMatchups = (leagueId) => supabase.from('league_matchups')
  .select('manager_id_a, manager_id_b, winner_manager_id, is_tie, score_a, score_b, tie_categories_count')
  .eq('league_id', leagueId).eq('week_type', 'regular_season')

// ── 球員／玩家排名（原 lib/server/playerRanks.js）──
export const findRankSettings = (leagueId) => supabase.from('league_settings')
  .select('scoring_type, batter_stat_categories, pitcher_stat_categories').eq('league_id', leagueId).single()
export const categoryWeights = (leagueId) => loadCategoryWeights(supabase, leagueId)
export const listDraftedPlayers = (leagueId) => supabase.from('draft_picks').select('manager_id, player_id').eq('league_id', leagueId).not('player_id', 'is', null)
export const listMembersByJoin = (leagueId) => supabase.from('league_members').select('manager_id, nickname, joined_at').eq('league_id', leagueId).order('joined_at', { ascending: true })
// 某個時間區間的 Z 分數（分頁讀完，每頁失敗重試 3 次）
export async function fetchPagedWindow(table, timeWindow) {
  const rows = []
  const pageSize = 1000
  for (let from = 0; ; from += pageSize) {
    let result = null
    for (let attempt = 0; attempt < 3; attempt++) {
      result = await supabase
        .from(table)
        .select('*')
        .eq('time_window', timeWindow)
        .order('player_id', { ascending: true })
        .range(from, from + pageSize - 1)
      if (!result.error) break
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
    }
    if (result.error) throw new Error(`${table}: ${result.error.message}`)
    rows.push(...(result.data || []))
    if (!result.data || result.data.length < pageSize) break
  }
  return rows
}
// 全部球員的名字與球隊（分頁讀完）
export async function fetchAllPlayerNames() {
  const map = new Map()
  const pageSize = 1000
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('player_list')
      .select('player_id, name, team')
      .order('player_id', { ascending: true })
      .range(from, from + pageSize - 1)
    if (error) throw new Error(`player_list: ${error.message}`)
    ;(data || []).forEach((p) => map.set(p.player_id, p))
    if (!data || data.length < pageSize) break
  }
  return map
}

// ── 歷史賽季（原 lib/server/history.js 與各 /api/history route）──
const HISTORY_PAGE = 1000

/** 分頁讀完整張查詢（Supabase 預設一次最多 1000 列）；失敗直接丟出 */
async function fetchAll(buildQuery) {
  const rows = []
  for (let from = 0; ; from += HISTORY_PAGE) {
    const { data, error } = await buildQuery().range(from, from + HISTORY_PAGE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < HISTORY_PAGE) break
  }
  return rows
}

export const listTestLeagueIds = () => supabase.from('test_league').select('league_id')
export const findTestLeague = (leagueId) => supabase.from('test_league').select('league_id').eq('league_id', leagueId).maybeSingle()
export const listArchivedLeagues = () => supabase.from('archived_leagues').select('league_id, season, note')
export const findArchivedLeague = (leagueId) => supabase.from('archived_leagues').select('league_id, season, note').eq('league_id', leagueId).maybeSingle()
export const findArchivedSeries = (leagueId) => supabase.from('archived_leagues').select('league_id, season, series_id').eq('league_id', leagueId).maybeSingle()
export const listSeriesLeagues = (seriesId) => supabase.from('archived_leagues').select('league_id, season').eq('series_id', seriesId).order('season', { ascending: true })
export const listFinishedLeagueIds = () => supabase.from('league_statuses').select('league_id').eq('status', 'finished')
export const listScheduleStarts = (ids) => fetchAll(() => supabase.from('league_schedule').select('league_id, week_start').in('league_id', ids).order('week_start', { ascending: true }).order('id', { ascending: true }))
export const listMyLeagueIds = (userId) => supabase.from('league_members').select('league_id').eq('manager_id', userId)
export const listMyLeagueIdsIn = (userId, leagueIds) => supabase.from('league_members').select('league_id').eq('manager_id', userId).in('league_id', leagueIds)
export const findMemberRole = (leagueId, userId) => supabase.from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', userId).maybeSingle()

// 總覽（多個聯盟一起讀）
export const listHistorySettings = (ids) => fetchAll(() => supabase.from('league_settings').select('league_id, league_name, scoring_type, max_teams, playoffs').in('league_id', ids).order('league_id'))
export const listHistoryMembers = (ids) => fetchAll(() => supabase.from('league_members').select('league_id, manager_id, nickname').in('league_id', ids).order('league_id').order('manager_id'))
export const listHistoryFinals = (ids) => fetchAll(() => supabase.from('league_final_standings').select('league_id, manager_id, rank').in('league_id', ids).order('league_id').order('manager_id'))
export const listHistoryStandings = (ids) => fetchAll(() => supabase.from('v_league_standings').select('league_id, manager_id, wins, losses, ties, rank').in('league_id', ids).order('league_id').order('manager_id'))
export const listLeagueNames = (ids) => supabase.from('league_settings').select('league_id, league_name').in('league_id', ids)
export const listArchivedSeasonRankings = (seriesId) => supabase.from('archived_season_rankings').select('season, rank, nickname, manager_id, wins, losses, ties, note').eq('series_id', seriesId).order('season').order('rank')

// 單一歷史聯盟的概況
export const loadHistoryLeagueRows = (leagueId) => Promise.all([
  supabase.from('league_settings').select('*').eq('league_id', leagueId).maybeSingle(),
  supabase.from('league_members').select('manager_id, nickname, role, managers (name)').eq('league_id', leagueId),
  supabase.from('v_league_standings').select('manager_id, nickname, wins, losses, ties, win_pct, rank, record_display, streak').eq('league_id', leagueId),
  supabase.from('league_final_standings').select('manager_id, rank').eq('league_id', leagueId),
  supabase.from('league_schedule').select('week_number, week_type, week_start, week_end, week_label').eq('league_id', leagueId).order('week_number', { ascending: true }),
  supabase.from('league_playoff_seeds').select('manager_id, seed').eq('league_id', leagueId).order('seed', { ascending: true }),
  supabase.from('league_playoff_bracket').select('matchup_id, round_number, bracket_type, bracket_label, manager_a_seed, manager_b_seed').eq('league_id', leagueId).order('round_number', { ascending: true }),
  supabase.from('league_playoff_eliminated').select('manager_id, eliminated').eq('league_id', leagueId),
  supabase.from('league_stat_category_weights').select('category_type, category_name, weight').eq('league_id', leagueId),
  supabase.from('transactions').select('transaction_id', { count: 'exact', head: true }).eq('league_id', leagueId),
  supabase.from('draft_picks').select('pick_id', { count: 'exact', head: true }).eq('league_id', leagueId),
])
export const listPlayoffMatchupsByIds = (ids) => fetchAll(() => supabase.from('league_matchups').select('id, week_number, end_date, updated_at, manager_id_a, manager_id_b, score_a, score_b, winner_manager_id, is_tie, tiebreak_winner_id').in('id', ids).order('id'))

// 對戰、異動、選秀
const HISTORY_MATCHUP_COLS = 'id, week_number, week_type, start_date, end_date, manager_id_a, score_a, manager_id_b, score_b, winner_manager_id, is_tie, tie_categories_count'
export const listHistoryMatchups = (leagueId) => fetchAll(() => supabase.from('league_matchups').select(HISTORY_MATCHUP_COLS).eq('league_id', leagueId).order('week_number').order('id'))
export const listHistoryWeekMatchups = (leagueId, week) => supabase.from('league_matchups').select(HISTORY_MATCHUP_COLS).eq('league_id', leagueId).eq('week_number', week).order('id')
export const listArchivedMatchupCategories = (leagueId, week) => supabase.from('archived_matchup_categories')
  .select('matchup_id, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b')
  .eq('league_id', leagueId).eq('week_number', week).order('sort_order', { ascending: true })
export const listMemberNicknames = (leagueId) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId)
export const listHistoryTransactions = (leagueId) => fetchAll(() => supabase.from('transactions').select('transaction_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id').eq('league_id', leagueId).order('transaction_time', { ascending: false }).order('transaction_id', { ascending: false }))
export const listHistoryDraftPicks = (leagueId) => fetchAll(() => supabase.from('draft_picks').select('pick_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked').eq('league_id', leagueId).order('pick_number', { ascending: true }).order('pick_id', { ascending: true }))
export const findDraftSettings = (leagueId) => supabase.from('league_settings').select('*').eq('league_id', leagueId).maybeSingle() // select('*')：draft_order_type 是 20270172 才新增的欄位，欄位還不存在時不能整個失敗（#503）；service 只取需要的欄位

// 一批球員 ID → 名字與球隊的列（分批查詢，避免網址太長；原 lib/server/historyPlayers.js）
export async function listPlayersByIds(ids) {
  const rows = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('player_list').select('player_id, name, team, batter_or_pitcher, english_last_name').in('player_id', ids.slice(i, i + 100))
    if (error) throw error
    rows.push(...(data || []))
  }
  return rows
}

// ── 同分／平手的說明（tieNotes.js）──
export const findScoringType = (leagueId) => supabase.from('league_settings').select('scoring_type').eq('league_id', leagueId).maybeSingle()
export const listRegularMatchupsForTies = (leagueId) => supabase.from('league_matchups')
  .select('week_number, manager_id_a, manager_id_b, score_a, score_b, winner_manager_id, is_tie, tie_categories_count')
  .eq('league_id', leagueId).eq('week_type', 'regular_season')
export const listMemberLots = (leagueId) => supabase.from('league_members').select('manager_id, tiebreak_lot').eq('league_id', leagueId)
export const findPlayoffTieBreaker = (leagueId) => supabase.from('league_settings').select('playoff_tie_breaker').eq('league_id', leagueId).maybeSingle()
export const listRegularWinners = (leagueId) => supabase.from('league_matchups')
  .select('manager_id_a, manager_id_b, winner_manager_id').eq('league_id', leagueId).eq('week_type', 'regular_season').not('winner_manager_id', 'is', null)
// 這個聯盟是否沿用舊名次（standings_rank_legacy 有資料＝已結束、沿用舊規則的聯盟；mv_league_standings 的 rank 以它為準）
export const countLegacyRanks = (leagueId) => supabase.from('standings_rank_legacy').select('manager_id', { count: 'exact', head: true }).eq('league_id', leagueId)
