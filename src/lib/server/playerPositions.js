import 'server-only'
import { inChunks, pagedQuery } from '@/lib/server/pagedQuery'

// 球員守位：查 v_batter_positions 與 v_pitcher_positions，合成 { player_id: position_list }。
// 這兩個 view 只在這個檔查（#248）；其他地方一律呼叫這裡的函式。
//   · 兩邊都有的球員（二刀流）以投手的為準（與原本「後寫的蓋掉前面的」相同）
//   · 預設任一查詢出錯就丟出（呼叫端的 withApi／try-catch 會回 500），不再靜靜地少守位
//   · { lenient: true }：查詢出錯只記 log、那個 view 當作沒有資料（給「守位只是顯示用、
//     其他欄位也是查不到就降級」的地方，例如球員總表、選秀室狀態輪詢）

const VIEWS = ['v_batter_positions', 'v_pitcher_positions'] // 順序有意義：後面的（投手）蓋掉前面的

function merge(results, lenient) {
  const map = {}
  results.forEach((res, i) => {
    if (res.error) {
      if (!lenient) throw res.error
      console.error(`讀取守位失敗（${VIEWS[i]}）:`, res.error)
      return
    }
    for (const row of res.data || []) map[row.player_id] = row.position_list
  })
  return map
}

// 一批球員的守位。id 一律用 inChunks 分批（整季交易紀錄的 id 很多，一次塞進網址會過長）；兩個 view 平行查
export async function getPositionMap(supabase, playerIds, { lenient = false } = {}) {
  const ids = Array.from(new Set(Array.from(playerIds || []).filter(Boolean)))
  if (ids.length === 0) return {}
  const results = await Promise.all(VIEWS.map((view) =>
    inChunks(ids, (chunk) => supabase.from(view).select('player_id, position_list').in('player_id', chunk))))
  return merge(results, lenient)
}

// 全部球員的守位（球員總表用）：兩個 view 各自分頁讀完（PostgREST 單次最多 1000 列）
export async function getAllPositionMap(supabase, { lenient = false } = {}) {
  const results = await Promise.all(VIEWS.map((view) =>
    pagedQuery(() => supabase.from(view).select('player_id, position_list').order('player_id', { ascending: true }))))
  return merge(results, lenient)
}

// 查不到守位時的預設：投手 'P'、打者 'Util'
export const defaultPositionList = (batterOrPitcher) => (batterOrPitcher === 'pitcher' ? 'P' : 'Util')
