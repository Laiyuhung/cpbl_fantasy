import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { ApiError } from '@/lib/shared/apiError'
import { getPositionMap } from '@/lib/server/playerPositions'

// 交易領域的資料存取：這個領域所有 supabase 的 .from()／.rpc() 都在這裡。
// 多數函式照 supabase 的習慣回 { data, error }，由 service 決定要不要把錯誤丟出（有些查詢出錯是容許的）。

const ACTIVE_STATUSES = ['pending', 'accepted']

/** 一筆交易（columns 預設全部）。找不到時 data 為 null */
export function getTrade(tradeId, columns = '*') {
  return supabase.from('pending_trade').select(columns).eq('id', tradeId).single()
}

/**
 * 交易狀態只能從「目前還是 pending」改走：發起人取消和對方接受同時發生時，後到的那個拿到 409，
 * 不會把已取消的交易又變成已接受。client 與 now 可以換（測試用）。
 */
export function makeTradeTransition(tradeId, { client = supabase, now = () => new Date() } = {}) {
  return async (patch) => {
    const { data: rows, error } = await client
      .from('pending_trade')
      .update({ ...patch, updated_at: now() })
      .eq('id', tradeId)
      .eq('status', 'pending')
      .select('id')
    if (error) throw error
    if (!rows || rows.length === 0) throw new ApiError(409, '這筆交易的狀態已經改變，請重新整理後再試')
  }
}

/** 聯盟設定的某幾欄 */
export function getLeagueSettings(leagueId, columns) {
  return supabase.from('league_settings').select(columns).eq('league_id', leagueId).single()
}

/** 否決票：資料庫一次寫入（兩個人同時投票不會互相覆蓋）。回傳最新的票陣列，已投過或狀態改變時為 null */
export function addVeto(tradeId, managerId) {
  return supabase.rpc('trade_add_veto', { p_trade: tradeId, p_manager: managerId })
}

/**
 * 管理員立即否決（#452）：只有「還是 accepted」的交易才改成 vetoed，同時記下管理員的否決票。
 * 回傳 true＝否決成功；false＝狀態已經改變（已成立、已被取消或已被別人否決）。
 * 排程履行交易時（資料庫 process_accepted_trades）會先鎖住這筆交易並重新確認狀態，所以兩邊不會同時生效。
 */
export async function commissionerVeto(tradeId, managerId, votes = [], { client = supabase, now = () => new Date() } = {}) {
  const { data: rows, error } = await client
    .from('pending_trade')
    .update({ status: 'vetoed', veto_votes: [...new Set([...votes, managerId])], updated_at: now() })
    .eq('id', tradeId)
    .eq('status', 'accepted')
    .select('id')
  if (error) throw error
  return Boolean(rows && rows.length > 0)
}

/** 這位經理人在這個聯盟「進行中」（pending／accepted）的交易，只含球員清單等必要欄位 */
export function listActiveTradesFor(leagueId, managerId) {
  return supabase
    .from('pending_trade')
    .select('id, status, initiator_manager_id, recipient_manager_id, initiator_player_ids, recipient_player_ids')
    .eq('league_id', leagueId)
    .or(`initiator_manager_id.eq.${managerId},recipient_manager_id.eq.${managerId}`)
    .in('status', ACTIVE_STATUSES)
}

/** 進行中的交易數量 */
export function countActiveTradesFor(leagueId, managerId) {
  return supabase
    .from('pending_trade')
    .select('*', { count: 'exact', head: true })
    .eq('league_id', leagueId)
    .in('status', ACTIVE_STATUSES)
    .or(`initiator_manager_id.eq.${managerId},recipient_manager_id.eq.${managerId}`)
}

/** 聯盟全部交易（新到舊），含雙方經理名稱 */
export function listLeagueTradesWithNames(leagueId) {
  return supabase
    .from('pending_trade')
    .select(`
      *,
      initiator:managers!fk_pending_trade_initiator (name),
      recipient:managers!fk_pending_trade_recipient (name)
    `)
    .eq('league_id', leagueId)
    .order('created_at', { ascending: false })
}

export function insertPendingTrade(row) {
  return supabase.from('pending_trade').insert([row])
}

/** 提案雙方是否都是聯盟成員 */
export function getMemberIds(leagueId, managerIds) {
  return supabase.from('league_members').select('manager_id').eq('league_id', leagueId).in('manager_id', managerIds)
}

/** 球員目前的持有者（player_id → manager_id） */
export function getOwnerRows(leagueId, playerIds) {
  if (!playerIds.length) return Promise.resolve({ data: [], error: null })
  return supabase.from('league_player_ownership').select('player_id, manager_id').eq('league_id', leagueId).in('player_id', playerIds)
}

export function listMemberNicknames(leagueId) {
  return supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId)
}

export function getMemberRole(leagueId, managerId) {
  return supabase.from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', managerId).single()
}

export function getPlayersBasic(playerIds) {
  return supabase.from('player_list').select('player_id, name, team, batter_or_pitcher').in('player_id', playerIds)
}

/** 某個數據區間的打擊／投球數據（球員清單） */
export function getBatterSummaries(timeWindow, playerIds) {
  return supabase.from('v_batting_summary').select('*').eq('time_window', timeWindow).in('player_id', playerIds)
}
export function getPitcherSummaries(timeWindow, playerIds) {
  return supabase.from('v_pitching_summary').select('*').eq('time_window', timeWindow).in('player_id', playerIds)
}

/** 球員守位（分批、平行查詢，出錯會丟出） */
export function getPositions(playerIds) {
  return getPositionMap(supabase, playerIds)
}
