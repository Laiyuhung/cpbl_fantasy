import 'server-only'
import { inChunks } from '@/lib/server/pagedQuery'

// 一批球員的守位：查 v_batter_positions 與 v_pitcher_positions，合成 { player_id: position_list }。
//   · id 一律用 inChunks 分批（整季交易紀錄的 id 很多，一次塞進網址會過長）；兩個 view 平行查
//   · 任一查詢出錯就丟出（呼叫端的 withApi／try-catch 會回 500），不再靜靜地少守位
//   · 兩邊都有的球員（二刀流）以投手的為準（與原本「後寫的蓋掉前面的」相同）
export async function getPositionMap(supabase, playerIds) {
  const ids = Array.from(new Set(Array.from(playerIds || []).filter(Boolean)))
  const map = {}
  if (ids.length === 0) return map
  const [bat, pit] = await Promise.all([
    inChunks(ids, (chunk) => supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', chunk)),
    inChunks(ids, (chunk) => supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', chunk)),
  ])
  if (bat.error) throw bat.error
  if (pit.error) throw pit.error
  for (const p of bat.data) map[p.player_id] = p.position_list
  for (const p of pit.data) map[p.player_id] = p.position_list
  return map
}

// 查不到守位時的預設：投手 'P'、打者 'Util'
export const defaultPositionList = (batterOrPitcher) => (batterOrPitcher === 'pitcher' ? 'P' : 'Util')
