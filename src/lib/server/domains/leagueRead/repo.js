import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getManagerLeagues } from '@/lib/server/getManagerLeagues'
import { withoutSimSchedule } from '@/lib/server/testData'
import { loadPreviewWeeks } from '@/lib/shared/startScoringOptions'

// 聯盟讀取聚合（首頁／導覽列／設定頁／球員頁 bootstrap）用到的查詢。回傳 { data, error }，由 service 決定怎麼處理錯誤。

// 首頁橫幅只顯示最新一則的標題：只取一筆、不含全文（完整公告在 /announcements 頁另外讀）（#239）
export function latestActiveAnnouncement() {
  return supabase.from('announcements').select('id, title, created_at').eq('is_active', true).order('created_at', { ascending: false }).limit(1)
}

export function majorGamesOn(date, { seesTest }) {
  const q = supabase.from('cpbl_schedule').select('*').eq('major_game', true).eq('date', date).order('game_no', { ascending: true })
  return seesTest ? q : withoutSimSchedule(q)
}

export function findManagerProfile(userId, columns) {
  return supabase.from('managers').select(columns).eq('manager_id', userId).single()
}

export function leaguesOfManager(userId, opts) {
  return getManagerLeagues(supabase, userId, opts)
}

// ── 設定頁 ──
export function findMemberRole(leagueId, userId) {
  return supabase.from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', userId).maybeSingle()
}

export function findLeagueSettings(leagueId) {
  return supabase.from('league_settings').select('*').eq('league_id', leagueId).single()
}

export function findLeagueStatus(leagueId) {
  return supabase.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle()
}

// 有這一列就代表「已鎖定隊伍」
export function findFinalized(leagueId) {
  return supabase.from('league_finalized_status').select('league_id').eq('league_id', leagueId).maybeSingle()
}

// 賽程預覽用的週次：舊的 schedule_date（2026、模擬）＋ schedule_week 的對戰週（2027 起）
export function previewWeeks() {
  return loadPreviewWeeks(supabase).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error }))
}

export function listDraftPicks(leagueId) {
  return supabase.from('draft_picks').select('pick_number, manager_id, player_id, round_number')
    .eq('league_id', leagueId).order('round_number', { ascending: true }).order('pick_number', { ascending: true })
}

export function listCategoryWeights(leagueId) {
  return supabase.from('league_stat_category_weights').select('category_type, category_name, weight')
    .eq('league_id', leagueId).order('category_type', { ascending: true }).order('category_name', { ascending: true })
}

export function listMemberNicknames(leagueId, managerIds) {
  return supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).in('manager_id', managerIds)
}

// ── 球員頁 ──
export function listEliminated(leagueId) {
  return supabase.from('league_playoff_eliminated').select('manager_id, eliminated').eq('league_id', leagueId).eq('eliminated', true)
}
