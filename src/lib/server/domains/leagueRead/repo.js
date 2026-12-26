import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getManagerLeagues } from '@/lib/server/getManagerLeagues'
import { withoutSimSchedule, getTestLeagueIds } from '@/lib/server/testData'
import { loadPreviewWeeks } from '@/lib/shared/startScoringOptions'
import { getLeagueOverviewData } from '@/lib/server/getLeagueOverviewData'
import { pagedQuery } from '@/lib/server/pagedQuery'
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage'
import { getClinchedManagerIds, addStandingsTieNotes } from '@/lib/server/domains/standings'
import { getPositionMap, getAllPositionMap } from '@/lib/server/playerPositions'
import { getAcquisitionWindow, countAcquisitions } from '@/lib/server/acquisitions'

// 聯盟讀取聚合（首頁／導覽列／設定頁／球員頁／聯盟首頁／陣容頁 bootstrap、聯盟總覽、公開聯盟列表、刪除聯盟）用到的查詢。回傳 { data, error }，由 service 決定怎麼處理錯誤。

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

// 新手引導：看過的時間（欄位由 20270164 建立；欄位還沒建時 error 有值，呼叫端當作「不知道」）
export function findOnboardingSeenAt(userId) {
  return supabase.from('managers').select('onboarding_seen_at').eq('manager_id', userId).maybeSingle()
}

// 只在還是 NULL 時才寫（冪等：重複呼叫不會改掉第一次看過的時間）
export function markOnboardingSeenAt(userId, at) {
  return supabase.from('managers').update({ onboarding_seen_at: at }).eq('manager_id', userId).is('onboarding_seen_at', null).select('manager_id')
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

// ── 聯盟總覽（/api/league/[id]）與刪除聯盟 ──
// 聯盟設定、賽程、狀態、成員一次取回；找不到聯盟時丟出 statusCode 404 的錯誤（由 service 轉成 ApiError）
export const leagueOverviewData = (leagueId) => getLeagueOverviewData(supabase, leagueId)

// 有這一列就代表「已鎖定隊伍」（.single()：查無此列時是 error，呼叫端只在「沒有錯誤且有資料」時當作已鎖定）
export function findFinalizedSingle(leagueId) {
  return supabase.from('league_finalized_status').select('league_id').eq('league_id', leagueId).single()
}

export function deleteTestLeagueLink(leagueId) {
  return supabase.from('test_league').delete().eq('league_id', leagueId)
}

// 刪除 league_settings 會連帶刪除聯盟的所有資料（外鍵 cascade）
export function deleteLeagueSettings(leagueId) {
  return supabase.from('league_settings').delete().eq('league_id', leagueId)
}

// ── 公開聯盟列表 ──
export function listPreDraftStatuses() {
  return supabase.from('league_statuses').select('league_id, status').eq('status', 'pre-draft')
}

export function listPublicLeagueSettings(leagueIds) {
  return supabase.from('league_settings')
    .select('league_id, league_name, max_teams, scoring_type, draft_type, playoffs, created_at, live_draft_time')
    .eq('make_league_publicly_viewable', 'Yes')
    .in('league_id', leagueIds)
}

export const testLeagueIds = () => getTestLeagueIds()

export function listFinalizedIn(leagueIds) {
  return supabase.from('league_finalized_status').select('league_id').in('league_id', leagueIds)
}

// 分頁讀完，避免超過 1000 列被靜默截斷
export function listMembersIn(leagueIds) {
  return pagedQuery(() => supabase.from('league_members').select('league_id, manager_id').in('league_id', leagueIds)
    .order('league_id', { ascending: true }).order('manager_id', { ascending: true }))
}

export function listPendingInvitesIn(leagueIds) {
  return supabase.from('league_invites').select('league_id, manager_id').eq('status', 'pending').in('league_id', leagueIds)
}

// ── 聯盟首頁（overview-bootstrap）與陣容頁（roster-bootstrap）共用 ──
export function findManagerNameMaybe(userId) {
  return supabase.from('managers').select('name, email_verified').eq('manager_id', userId).maybeSingle()
}

export function listWeekMatchups(leagueId, weekNumber) {
  return supabase.from('league_matchups').select('*').eq('league_id', leagueId).eq('week_number', weekNumber)
}

export function listStandings(leagueId) {
  return supabase.from('v_league_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
}

export function listLiveStandings(leagueId) {
  return supabase.from('v_live_league_standings').select('*').eq('league_id', leagueId).order('rank', { ascending: true })
}

export function listWaiverPriority(leagueId) {
  return supabase.from('waiver_priority').select('manager_id, rank').eq('league_id', leagueId)
}

// 整季的交易紀錄（分頁讀完）
export function listTransactions(leagueId) {
  return pagedQuery(() => supabase.from('transactions').select('*').eq('league_id', leagueId)
    .order('transaction_time', { ascending: false }).order('transaction_id', { ascending: false }))
}

// 已處理完（不是 pending／canceled）且已過 waiver 期的申請
export function listProcessedWaivers(leagueId, today) {
  return supabase.from('waiver_claims').select('*').eq('league_id', leagueId)
    .not('status', 'in', '("pending","canceled")').lte('off_waiver', today).order('updated_at', { ascending: false })
}

export function listWatchedIds(leagueId, managerId) {
  return supabase.from('watched_players').select('player_id').eq('league_id', leagueId).eq('manager_id', managerId)
}

// filters：testDataFilters(leagueId) 的結果（看不到測試資料的人排除模擬賽程）
export function listMajorGamesOn(date, filters) {
  return filters.sched(supabase.from('cpbl_schedule').select('*').eq('date', date).eq('major_game', true))
}

export function listStartingLineup(date) {
  return supabase.from('starting_lineup').select('team, player_id, batting_no').eq('date', date)
}

export function listStartingPitchers(date) {
  return supabase.from('starting_pitcher').select('player_id').eq('date', date)
}

export function listLeagueOwnerships(leagueId) {
  return supabase.from('league_player_ownership').select('player_id, league_id, manager_id, status').eq('league_id', leagueId)
}

// 持有率：全站掃描很重，用共用的 60 秒快取（和陣容頁、球員頁同一份）
export const rosterPercentageMap = () => getRosterPercentageMap(supabase)

export function findLockEliminated(leagueId) {
  return supabase.from('league_settings').select('lock_eliminated_teams').eq('league_id', leagueId).single()
}

export const clinchedManagerIds = (leagueId, opts) => getClinchedManagerIds(leagueId, opts)
export const withTieNotes = (leagueId, rows, mode) => addStandingsTieNotes(leagueId, rows, mode)

export function listPlayerBasics(playerIds) {
  return supabase.from('player_list').select('player_id, name, batter_or_pitcher, team').in('player_id', playerIds)
}

export const positionMap = (playerIds) => getPositionMap(supabase, playerIds)

// ── 陣容頁（roster-bootstrap）──
// 已封存的賽季（見 supabase/migrations/20261201）：只保留最後一天的陣容
export function findArchived(leagueId) {
  return supabase.from('archived_leagues').select('league_id').eq('league_id', leagueId).maybeSingle()
}

export function listRosterWithPlayers(leagueId, managerId, gameDate) {
  return supabase.from('league_roster_positions')
    .select(`
      *,
      player:player_list (
        player_id,
        name,
        team,
        batter_or_pitcher,
        identity
      )
    `)
    .eq('league_id', leagueId)
    .eq('manager_id', managerId)
    .eq('game_date', gameDate)
}

export function listRealLifeStatusIn(playerIds) {
  return supabase.from('real_life_player_status').select('player_id, status').in('player_id', playerIds)
}

export const acquisitionWindow = (opts) => getAcquisitionWindow(supabase, opts)
export const countManagerAcquisitions = (opts) => countAcquisitions(supabase, opts)

export function findWeeklyPitcherIp(leagueId, managerId, weekNumber) {
  return supabase.from('v_weekly_manager_stats').select('p_ip')
    .eq('league_id', leagueId).eq('manager_id', managerId).eq('week_number', weekNumber).single()
}

// filters：testDataFilters(leagueId) 的結果（看不到測試資料的人排除模擬成績）
export function listMajorDailyStats(table, gameDate, filters) {
  return filters.stats(supabase.from(table).select('*').eq('is_major', true).eq('game_date', gameDate))
}

export function listAllCategoryWeights(leagueId) {
  return supabase.from('league_stat_category_weights').select('category_type, category_name, weight').eq('league_id', leagueId)
}

// 球員總表（非精簡版才用）：全部球員、守位、真實狀態
export function listAllPlayers() {
  return pagedQuery(() => supabase.from('player_list').select('*').order('add_date', { ascending: false }).order('player_id', { ascending: true }))
}

// 球員總表的守位：查不到只記 log、降級成沒有守位（和同一份總表的其他欄位一樣不讓整頁失敗）
export const allPositionMapLenient = () => getAllPositionMap(supabase, { lenient: true })

export function listAllRealLifeStatus() {
  return pagedQuery(() => supabase.from('real_life_player_status').select('player_id, status').order('player_id', { ascending: true }))
}

export function listMemberNicknamesAll(leagueId) {
  return supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId)
}

// 我參與、還在進行中（pending／accepted）的交易
export function listMyActiveTrades(leagueId, managerId) {
  return supabase.from('pending_trade')
    .select('status, initiator_player_ids, recipient_player_ids')
    .eq('league_id', leagueId)
    .in('status', ['pending', 'accepted'])
    .or(`initiator_manager_id.eq.${managerId},recipient_manager_id.eq.${managerId}`)
}
