import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { inChunks } from '@/lib/server/pagedQuery'
import { getLeagueWeek } from '@/lib/server/leagueSchedule'
import { loadCategoryWeights } from '@/lib/server/leagueScoring'

// 對戰領域的資料存取：這個領域所有 supabase 的 .from() 都在這裡。多數函式回 { data, error }，由 service 決定出錯要不要丟。

export function listMatchupsOfWeek(leagueId, week) {
  return supabase.from('league_matchups').select('*').eq('league_id', leagueId).eq('week_number', week)
}

export function listSchedule(leagueId) {
  return supabase
    .from('league_schedule')
    .select('week_number, week_start, week_end, week_type, week_label, id')
    .eq('league_id', leagueId)
    .order('week_number', { ascending: true })
}

/** 已封存的賽季（見 supabase/migrations/20261201）：資料在 archived_leagues，這裡只取是否封存與賽季 */
export function getArchived(leagueId, columns = 'league_id, season') {
  return supabase.from('archived_leagues').select(columns).eq('league_id', leagueId).maybeSingle()
}

export function listArchivedCategories(leagueId, week) {
  return supabase
    .from('archived_matchup_categories')
    .select('matchup_id, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b')
    .eq('league_id', leagueId)
    .eq('week_number', week)
    .order('sort_order', { ascending: true })
}

export function getSettings(leagueId, columns) {
  return supabase.from('league_settings').select(columns).eq('league_id', leagueId).single()
}

export function loadWeights(leagueId) {
  return loadCategoryWeights(supabase, leagueId)
}

export function listWeeklyManagerStats(leagueId, week, managerIds) {
  let q = supabase.from('v_weekly_manager_stats').select('*').eq('league_id', leagueId).eq('week_number', week)
  if (managerIds) q = q.in('manager_id', managerIds)
  return q
}

export function listMembersWithNames(leagueId) {
  return supabase.from('league_members').select('manager_id, nickname, managers (name)').eq('league_id', leagueId)
}

export function listNicknames(leagueId, managerIds) {
  return supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).in('manager_id', managerIds)
}

export function listStandingsRecords(leagueId) {
  return supabase.from('v_league_standings').select('manager_id, wins, losses, ties').eq('league_id', leagueId)
}

/** 某位經理在某一週的對戰（只有自己這一場） */
export function getMatchupOfManager(leagueId, week, managerId) {
  return supabase.from('league_matchups').select('id, manager_id_a, manager_id_b, score_a, score_b')
    .eq('league_id', leagueId).eq('week_number', week)
    .or(`manager_id_a.eq.${managerId},manager_id_b.eq.${managerId}`).limit(1).maybeSingle()
}

/** 某天所屬的聯盟週 → { row, ... } */
export function findWeek(leagueId, date) {
  return getLeagueWeek(supabase, leagueId, date)
}

/** 每週球員明細（打擊／投球）；managerId 有給就只取那位 */
export function listWeeklyPlayerStats(view, leagueId, week, managerId) {
  let q = supabase.from(view).select('*').eq('league_id', leagueId).eq('week_number', week)
  if (managerId) q = q.eq('manager_id', managerId)
  return q
}

export function listPlayersBasic(playerIds) {
  return inChunks(playerIds, (chunk) => supabase.from('player_list').select('player_id, name, team').in('player_id', chunk))
}

// ── 當日 box（今天的原料）──
export function listStarters(leagueId, date) {
  return supabase.from('league_roster_positions').select('manager_id, player_id, position')
    .eq('league_id', leagueId).eq('game_date', date).not('position', 'in', '(BN,IL,NA,SUSP)')
}

/** 已登錄的成績；filters 是 testDataFilters(leagueId) 的結果（排除測試資料） */
export function listRecordedStats(filters, table, columns, date) {
  return filters.stats(supabase.from(table).select(columns).eq('is_major', true).eq('game_date', date))
}

export function listPlayersWithRole(playerIds) {
  return supabase.from('player_list').select('player_id, name, team, batter_or_pitcher').in('player_id', playerIds)
}
