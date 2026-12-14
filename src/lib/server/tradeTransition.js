import 'server-only'
import { ApiError } from '@/lib/server/handler'

/**
 * 交易狀態只能從「目前還是 pending」改走：發起人取消和對方接受同時發生時，後到的那個拿到 409，
 * 不會把已取消的交易又變成已接受。
 */
export function makeTradeTransition(supabase, tradeId, now = () => new Date()) {
  return async (patch) => {
    const { data: rows, error } = await supabase
      .from('pending_trade')
      .update({ ...patch, updated_at: now() })
      .eq('id', tradeId)
      .eq('status', 'pending')
      .select('id')
    if (error) throw error
    if (!rows || rows.length === 0) throw new ApiError(409, '這筆交易的狀態已經改變，請重新整理後再試')
  }
}
