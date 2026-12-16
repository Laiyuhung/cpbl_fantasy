import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { pagedQuery } from '@/lib/server/pagedQuery'
import { withoutSimStats } from '@/lib/server/testData'
import { getPositionMap } from '@/lib/server/playerPositions'
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage'
import { loadLeagueScoring } from '@/lib/server/leagueScoring'

// 球員資料（player_list）、守位、真實狀態與每日成績（batting_stats／pitching_stats）的查詢。

// 球員頭像用的英文姓：只列有填的
export function listEnglishLastNames() {
  return pagedQuery(() => supabase
    .from('player_list')
    .select('player_id, english_last_name')
    .not('english_last_name', 'is', null)
    .order('player_id', { ascending: true }))
}

export function insertPlayer(row) {
  return supabase.from('player_list').insert(row).select('player_id').single()
}

// 分頁撈到完（每頁 1000）：available = true 的球員名單
export async function listAvailablePlayerNames() {
  const pageSize = 1000
  let all = []
  for (let page = 0; ; page++) {
    const { data, error } = await supabase.from('player_list').select('name, batter_or_pitcher').eq('available', true).order('player_id', { ascending: true }).range(page * pageSize, (page + 1) * pageSize - 1)
    if (error) throw error // 原始錯誤交給 friendlyError 轉成中文，不把資料庫訊息包進回應
    all = all.concat(data)
    if (data.length < pageSize) return all
  }
}

// 分頁查詢某區間的一軍成績，直到撈完；hideSim：不含模擬賽季資料
export async function listMajorStats(tableName, from, to, hideSim) {
  const pageSize = 1000
  let all = []
  for (let page = 0; ; page++) {
    let query = supabase
      .from(tableName)
      .select('*')
      .eq('is_major', true)
      .gte('game_date', from)
      .lte('game_date', to)
      .order('id', { ascending: true })
      .range(page * pageSize, (page + 1) * pageSize - 1)
    if (hideSim) query = withoutSimStats(query)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    all = all.concat(data)
    if (data.length < pageSize) return all
  }
}

// ── 球員基本資料（player-basic）──
export function findPlayerBasic(playerId) {
  return supabase.from('player_list').select('player_id, name, team, identity, batter_or_pitcher').eq('player_id', playerId).maybeSingle()
}

export function findRealLifeStatus(playerId) {
  return supabase.from('real_life_player_status').select('status').eq('player_id', playerId).maybeSingle()
}

export const positionMap = (playerIds) => getPositionMap(supabase, playerIds)

// filters：testDataFilters(leagueId) 的結果（看不到測試資料的人排除模擬賽程）
export function listMajorGamesOn(date, filters) {
  return filters.sched(supabase.from('cpbl_schedule').select('*').eq('date', date).eq('major_game', true))
}

export const rosterPercentageMap = () => getRosterPercentageMap(supabase)

// ── 球員詳細視窗（player-detail）──
export function findLeagueScoringSettings(leagueId) {
  return supabase.from('league_settings')
    .select('scoring_type, batter_stat_categories, pitcher_stat_categories, roster_positions')
    .eq('league_id', leagueId)
    .single()
}

// ── 單日成績（daily-batting／daily-pitching）──
// hideSim：不含模擬賽季的假成績（只有測試聯盟與管理員看得到）
export function listMajorStatsOn(table, date, hideSim) {
  const q = supabase.from(table).select('*').eq('is_major', true).eq('game_date', date)
  return hideSim ? withoutSimStats(q) : q
}

export const leagueScoring = (leagueId) => loadLeagueScoring(supabase, leagueId)
