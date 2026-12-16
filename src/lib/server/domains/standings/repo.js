import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getClinchedManagerIds } from '@/lib/server/clinchedPlayoffs'

// 排名、季後賽、對戰紀錄、隊伍鎖定的資料表／函式操作。回傳 { data, error }，由 service 決定怎麼處理錯誤。

export const listStandings = (leagueId) => supabase.from('v_league_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
export const listLiveStandings = (leagueId) => supabase.from('v_live_league_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
export const listWaiverPriority = (leagueId) => supabase.from('waiver_priority').select('manager_id, rank').eq('league_id', leagueId)
// 已確定晉級季後賽的人（需要傳入已讀到的排名，避免重複查）
export const clinchedManagerIds = (leagueId, standings) => getClinchedManagerIds(supabase, leagueId, { standings })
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
export const deleteFinalized = (leagueId) => supabase.from('league_finalized_status').delete().eq('league_id', leagueId)
