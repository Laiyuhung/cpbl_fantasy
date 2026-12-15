import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { pagedQuery } from '@/lib/server/pagedQuery'
import { withoutSimStats } from '@/lib/server/testData'

// 球員資料（playerslist／player_list）與每日成績（batting_stats／pitching_stats）的查詢。

// 球員頭像用的英文姓：只列有填的
export function listEnglishLastNames() {
  return pagedQuery(() => supabase
    .from('player_list')
    .select('player_id, english_last_name')
    .not('english_last_name', 'is', null)
    .order('player_id', { ascending: true }))
}

export function findMaxPlayerNo() {
  return supabase.from('playerslist').select('Player_no').order('Player_no', { ascending: false }).limit(1).single()
}

export function insertPlayer(row) {
  return supabase.from('playerslist').insert([row])
}

// 分頁撈到完（每頁 1000）：Available = 'V' 的球員名單
export async function listAvailablePlayerNames() {
  const pageSize = 1000
  let all = []
  for (let page = 0; ; page++) {
    const { data, error } = await supabase.from('playerslist').select('Name, B_or_P').eq('Available', 'V').range(page * pageSize, (page + 1) * pageSize - 1)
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
