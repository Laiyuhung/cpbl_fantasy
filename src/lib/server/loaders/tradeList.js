import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'

// 這位經理人在這個聯盟「進行中」（pending／accepted）的交易。呼叫端要先確認身分（requireSelf）。
// 出錯丟出原始錯誤（withApi 轉成 friendlyError；bootstrap 當成沒有這份資料）。
export async function loadTradeList(leagueId, managerId) {
  const { data: trades, error } = await supabase
    .from('pending_trade')
    .select('id, status, initiator_manager_id, recipient_manager_id, initiator_player_ids, recipient_player_ids')
    .eq('league_id', leagueId)
    .or(`initiator_manager_id.eq.${managerId},recipient_manager_id.eq.${managerId}`)
    .in('status', ['pending', 'accepted'])
  if (error) throw error
  return { trades }
}
