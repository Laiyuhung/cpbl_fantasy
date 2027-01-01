import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getPositionMap } from '@/lib/server/playerPositions'
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage'
import { pagedQuery } from '@/lib/server/pagedQuery'

// 後台「聯盟與經理管理」的資料存取：這個領域所有 supabase 的 .from()／.rpc() 都在這裡。
// 回傳 { data, error }（照 supabase 的習慣），由 service 決定要不要把錯誤丟出（有些查詢出錯是容許的）。
// 會改到別的領域資料（最終排名、成員移轉）的寫入不在這裡，由 service 呼叫那個領域的 index.js。

// ── 聯盟列表（後台聯盟監控）──
export const listLeagueSettings = () => supabase
  .from('league_settings')
  .select('league_id, league_name, draft_type, scoring_type, max_teams, live_draft_time, manual_draft_deadline, start_scoring_on, playoffs, created_at, renewed_from')
  .order('created_at', { ascending: false })
export const listStatuses = (leagueIds) => supabase.from('league_statuses').select('league_id, status').in('league_id', leagueIds)
export const listMembersOf = (leagueIds) => supabase.from('league_members').select('league_id, manager_id, nickname, role').in('league_id', leagueIds)
export const listPendingInvitesOf = (leagueIds) => supabase.from('league_invites').select('league_id, manager_id').in('league_id', leagueIds).eq('status', 'pending')
export const listFinalizedOf = (leagueIds) => supabase.from('league_finalized_status').select('league_id').in('league_id', leagueIds)
export const listSchedulesOf = (leagueIds) => supabase
  .from('league_schedule')
  .select('league_id, week_number, week_start, week_end')
  .in('league_id', leagueIds)
  .order('week_number', { ascending: true })
export const listTestLeagueIds = () => supabase.from('test_league').select('league_id')
/** 手動登錄的草稿列（#503；表還沒建時回錯誤，service 當作沒有） */
export const listOfflineDraftsOf = (leagueIds) => supabase.from('league_offline_drafts').select('league_id, state').in('league_id', leagueIds)

// ── 單一聯盟 ──
/** 聯盟是否存在（找不到時 .single() 會回 error） */
export const getLeague = (leagueId) => supabase.from('league_settings').select('league_id').eq('league_id', leagueId).single()
/** 聯盟是否存在（找不到時 data 為 null，不回 error） */
export const findLeague = (leagueId) => supabase.from('league_settings').select('league_id').eq('league_id', leagueId).maybeSingle()
export const upsertLeagueStatus = (leagueId, status) => supabase.from('league_statuses').upsert({ league_id: leagueId, status }, { onConflict: 'league_id' })
export const markTestLeague = (leagueId) => supabase.from('test_league').upsert({ league_id: leagueId }, { onConflict: 'league_id' })
export const unmarkTestLeague = (leagueId) => supabase.from('test_league').delete().eq('league_id', leagueId)

// ── 成員 ──
export const listMembersWithNames = (leagueId) => supabase
  .from('league_members')
  .select('manager_id, nickname, role, managers(name)')
  .eq('league_id', leagueId)
  .order('joined_at', { ascending: true })
export const listMemberNicknames = (leagueId) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId)

// ── 某天的名單（後台名單監控）──
export function listRosterPositions(leagueId, gameDate, managerId) {
  let query = supabase
    .from('league_roster_positions')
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
    .eq('game_date', gameDate)
  if (managerId) query = query.eq('manager_id', managerId)
  return query
}
/** 守位（分批、平行查詢，出錯會丟出） */
export const positionMapOf = (playerIds) => getPositionMap(supabase, playerIds)
export const listRealLifeStatus = () => supabase.from('real_life_player_status').select('player_id, status')
export const listMajorGamesOn = (date) => supabase.from('cpbl_schedule').select('*').eq('date', date).eq('major_game', true)

// ── 異動紀錄（後台異動監控）──
export const listTransactions = (leagueId) => pagedQuery(() => supabase
  .from('transactions')
  .select('*')
  .eq('league_id', leagueId)
  .order('transaction_time', { ascending: false })
  .order('transaction_id', { ascending: false }))
export const listWaiverClaims = (leagueId) => supabase
  .from('waiver_claims')
  .select('*')
  .eq('league_id', leagueId)
  .order('status', { ascending: false })
  .order('off_waiver', { ascending: false })
export const listWaiverPriority = (leagueId) => supabase.from('waiver_priority').select('manager_id, rank').eq('league_id', leagueId)
/** 持有率：共用的 60 秒快取 */
export const rosterPercentageMap = () => getRosterPercentageMap(supabase)
export const listPlayers = (playerIds) => supabase.from('player_list').select('player_id, name, batter_or_pitcher, team').in('player_id', playerIds)

// ── 玩家帳號（後台玩家監控、額度管理）──
/** 全部玩家。PostgREST 單次最多回 1000 筆，managers 已超過，所以分頁讀完（排序加 manager_id 讓分頁穩定） */
export async function listAllManagers() {
  const managers = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('managers')
      .select('manager_id, name, email_address, must_change_password, email_verified, verification_token, verification_token_expires, created_at, verification_email_sent_count, last_verification_email_sent_at')
      .order('created_at', { ascending: false })
      .order('manager_id', { ascending: true })
      .range(from, from + 999)
    if (error) return { data: null, error }
    managers.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return { data: managers, error: null }
}
export const findManagerName = (managerId) => supabase.from('managers').select('name').eq('manager_id', managerId).maybeSingle()
export const findManager = (managerId) => supabase.from('managers').select('manager_id, name').eq('manager_id', managerId).maybeSingle()

// ── 移轉隊伍（讀取；寫入在 membership 領域）──
export const findMemberWithName = (leagueId, managerId) => supabase
  .from('league_members')
  .select('manager_id, role, nickname, managers(name)')
  .eq('league_id', leagueId)
  .eq('manager_id', managerId)
  .maybeSingle()
export const findMemberId = (leagueId, managerId) => supabase.from('league_members').select('manager_id').eq('league_id', leagueId).eq('manager_id', managerId).maybeSingle()
export const findMemberRole = (leagueId, managerId) => supabase.from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', managerId).maybeSingle()
