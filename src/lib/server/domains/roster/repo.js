import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { pagedQuery } from '@/lib/server/pagedQuery'
import { getPositionMap } from '@/lib/server/playerPositions'
import { getAcquisitionUsage } from '@/lib/server/acquisitions'
import { getLeagueWeek } from '@/lib/server/leagueSchedule'
import { syncRosterForward } from '@/lib/server/rosterSync'
import { testDataFilters } from '@/lib/server/testData'
import { createLeagueRepo } from '@/lib/server/repos/leagueRepo'

// 名單、加人丟人、異動紀錄、Waiver、關注名單的資料表／函式操作。回傳 { data, error }，由 service 決定怎麼處理錯誤。

// ── 名單移動 ──
export const listRosterForDay = (leagueId, managerId, date) => supabase.from('league_roster_positions')
  .select('player_id, position, player:player_list (player_id, name, identity, batter_or_pitcher)')
  .eq('league_id', leagueId).eq('manager_id', managerId).eq('game_date', date)
export const findPlayerTeam = (playerId) => supabase.from('player_list').select('team').eq('player_id', playerId).single()
export const findLeagueRosterPositions = (leagueId) => supabase.from('league_settings').select('roster_positions').eq('league_id', leagueId).single()
export const findRealLifeStatus = (playerId) => supabase.from('real_life_player_status').select('status').eq('player_id', playerId).single()
export const noData = () => Promise.resolve({ data: null })
// 球員所屬球隊今天的主要賽事（測試聯盟篩選模擬賽程）
export async function findTeamGame(leagueId, team, date, { anonymous = false } = {}) {
  const f = await testDataFilters(leagueId, { anonymous })
  return f.sched(supabase.from('cpbl_schedule').select('*').eq('major_game', true).or(`home.eq.${team},away.eq.${team}`).eq('date', date)).single()
}
// #104：改當天（交換的兩位球員一起）並把當天整份陣容覆蓋到之後每一天，在資料庫同一個交易內完成
export const rosterMoveRpc = (leagueId, managerId, date, updates) => supabase.rpc('roster_move', { p_league_id: leagueId, p_manager_id: managerId, p_date: date, p_updates: updates })

// ── 加人（可附帶丟人，addDrop.js）──
// 名單上限、外籍上限、NA 格位、Waiver 天數、每週加人上限的判斷要用到的設定
export const findAddDropSettings = (leagueId) => createLeagueRepo(supabase).getSettings(
  leagueId,
  'roster_positions, foreigner_on_team_limit, foreigner_active_limit, waiver_players_unfreeze_time, max_acquisitions_per_week, allow_injured_to_injury_slot'
)
// #271：查不到球員時 data 為 null（不用 .single()，避免變成 500）
export const findPlayerTeamName = (playerId) => supabase.from('player_list').select('team, name').eq('player_id', playerId).maybeSingle()
export const findPlayerRow = (playerId) => supabase.from('player_list').select('*').eq('player_id', playerId).maybeSingle()
export const findOwnershipOf = (leagueId, managerId, playerId) => supabase.from('league_player_ownership').select('*').eq('league_id', leagueId).eq('manager_id', managerId).eq('player_id', playerId).single()
export const listRosterIdentities = (leagueId, managerId, date) => supabase.from('league_roster_positions').select('position, player_id, player:player_list(identity)')
  .eq('league_id', leagueId).eq('manager_id', managerId).eq('game_date', date)
// 今天還沒有名單（例如開季前）時，找最近的未來日期
export const findNextRosterDate = (leagueId, managerId, fromDate) => supabase.from('league_roster_positions').select('game_date')
  .eq('league_id', leagueId).eq('manager_id', managerId).gte('game_date', fromDate).order('game_date', { ascending: true }).limit(1)
export const listScheduleWeeks = (leagueId) => supabase.from('league_schedule').select('week_number, week_start, week_end').eq('league_id', leagueId).order('week_number', { ascending: true })
// #96：持有、名單、丟人、往後同步、異動紀錄在資料庫同一個交易完成
export const addDropPlayerRpc = (args) => supabase.rpc('add_drop_player', args)

// ── 釋出球員（ownership DELETE）──
export const findOwnership = (leagueId, playerId) => supabase.from('league_player_ownership').select('id, status, manager_id, acquired_at').eq('league_id', leagueId).eq('player_id', playerId).maybeSingle()
export const findDropPlayer = (playerId) => supabase.from('player_list').select('team, name').eq('player_id', playerId).single()
export const findRosterPosition = (leagueId, managerId, playerId, date) => supabase.from('league_roster_positions').select('position').eq('league_id', leagueId).eq('manager_id', managerId).eq('player_id', playerId).eq('game_date', date).maybeSingle()
export async function findTeamGameTime(leagueId, team, date, { anonymous = false } = {}) {
  const f = await testDataFilters(leagueId, { anonymous })
  return f.sched(supabase.from('cpbl_schedule').select('time, is_postponed').eq('date', date).eq('major_game', true).or(`home.eq.${team},away.eq.${team}`)).single()
}
export const findWaiverUnfreezeTime = (leagueId) => supabase.from('league_settings').select('waiver_players_unfreeze_time').eq('league_id', leagueId).single()
export const deleteRosterFrom = (leagueId, managerId, playerId, fromDate) => supabase.from('league_roster_positions').delete().eq('league_id', leagueId).eq('manager_id', managerId).eq('player_id', playerId).gte('game_date', fromDate)
export const syncForward = (leagueId, managerId, fromDate) => syncRosterForward(supabase, { leagueId, managerId, fromDate })
export const deleteOwnership = (id) => supabase.from('league_player_ownership').delete().eq('id', id)
export const detachOwnershipToWaiver = (id, nowIso, offWaiver) => supabase.from('league_player_ownership').update({ status: 'Waiver', acquired_at: nowIso, manager_id: null, off_waiver: offWaiver }).eq('id', id)
export const insertDropTransaction = (leagueId, playerId, managerId, nowIso) => supabase.from('transactions').insert({ league_id: leagueId, player_id: playerId, manager_id: managerId, transaction_type: 'DROP', transaction_time: nowIso })

// ── 加人次數 ──
export const listMemberIds = (leagueId) => supabase.from('league_members').select('manager_id').eq('league_id', leagueId)
export const findMaxAcquisitions = (leagueId) => supabase.from('league_settings').select('max_acquisitions_per_week').eq('league_id', leagueId).single()
export const acquisitionUsage = (opts) => getAcquisitionUsage(supabase, opts)

// ── 異動紀錄 ──
export const listTransactions = (leagueId) => pagedQuery(() => supabase.from('transactions').select('*').eq('league_id', leagueId).order('transaction_time', { ascending: false }).order('transaction_id', { ascending: false }))
export const listFinishedWaivers = (leagueId, todayTw) => supabase.from('waiver_claims').select('*').eq('league_id', leagueId).not('status', 'in', '("pending","canceled")').lte('off_waiver', todayTw).order('updated_at', { ascending: false })
export const listNicknames = (leagueId) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId)
export const listPlayersByIds = (ids) => supabase.from('player_list').select('player_id, name, batter_or_pitcher, team').in('player_id', ids)
export const positionMap = (ids) => getPositionMap(supabase, ids)

// ── 本週 IP ──
export const leagueWeek = (leagueId, date) => getLeagueWeek(supabase, leagueId, date, 'week_number, week_start, week_end')
export const listActivePitcherRows = (leagueId, managerId, weekStart, weekEnd) => supabase.from('league_roster_positions').select('player_id, game_date, position')
  .eq('league_id', leagueId).eq('manager_id', managerId).gte('game_date', weekStart).lte('game_date', weekEnd).not('position', 'in', '(BN,IL,NA,SUSP)')
export const findWeeklyIp = (leagueId, managerId, weekNumber) => supabase.from('v_weekly_manager_stats').select('p_ip').eq('league_id', leagueId).eq('manager_id', managerId).eq('week_number', weekNumber).single()
export const countAcquisitionsBetween = (leagueId, managerId, startIso, endIso) => supabase.from('transactions').select('*', { count: 'exact', head: true })
  .eq('league_id', leagueId).eq('manager_id', managerId).in('transaction_type', ['ADD', 'WAIVER ADD']).gte('transaction_time', startIso).lte('transaction_time', endIso)

// ── Waiver ──
export const findOwnedPlayer = (leagueId, playerId, managerId) => supabase.from('league_player_ownership').select('player_id').eq('league_id', leagueId).eq('player_id', playerId).eq('manager_id', managerId).maybeSingle()
export const findWaiverOwnership = (leagueId, playerId) => supabase.from('league_player_ownership').select('status, off_waiver, manager_id').eq('league_id', leagueId).eq('player_id', playerId).maybeSingle()
export const addWaiverClaimRpc = (args) => supabase.rpc('add_waiver_claim', args)
const CLAIM_COLS = '*, player:player_list!fk_waiver_player_add (name, team, identity), drop_player:player_list!fk_waiver_player_drop (name, team, identity)'
export const listPendingClaims = (leagueId, managerId) => supabase.from('waiver_claims').select(CLAIM_COLS).eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').order('off_waiver', { ascending: true }).order('personal_priority', { ascending: true })
export const listClaimsDoneOn = (leagueId, managerId, date) => supabase.from('waiver_claims').select(CLAIM_COLS).eq('league_id', leagueId).eq('manager_id', managerId).eq('off_waiver', date).neq('status', 'pending').order('personal_priority', { ascending: true })
export const listOthersClaimsOn = (leagueId, managerId, date, playerIds) => supabase.from('waiver_claims').select('player_id, manager_id, status, waiver_rank, personal_priority').eq('league_id', leagueId).eq('off_waiver', date).in('player_id', playerIds).neq('manager_id', managerId).neq('status', 'pending')
export const listNicknamesOf = (leagueId, managerIds) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).in('manager_id', managerIds)
export const removeWaiverClaimRpc = (managerId, claimId) => supabase.rpc('remove_waiver_claim', { p_manager_id: managerId, p_claim_id: claimId })
export const reorderWaiverClaimsRpc = (managerId, claimIds) => supabase.rpc('reorder_waiver_claims', { p_manager_id: managerId, p_claim_ids: claimIds })

// ── 關注名單 ──
export const insertWatched = (row) => supabase.from('watched_players').insert(row).select().single()
export const deleteWatched = (leagueId, managerId, playerId) => supabase.from('watched_players').delete().eq('league_id', leagueId).eq('manager_id', managerId).eq('player_id', playerId)
