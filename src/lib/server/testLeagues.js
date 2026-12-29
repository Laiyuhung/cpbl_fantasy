import 'server-only'
// 測試聯盟清單（test_league 資料表）。只依賴 supabaseAdmin，不依賴登入身分，
// 所以 auth.js 可以靜態 import 它；與登入身分有關的可見範圍判斷留在 testData.js（它 re-export 這裡的函式，維持相容）。
import supabaseAdmin from '@/lib/server/supabaseAdmin'

let testCache = null // { ids:Set, at }
const TTL = 30_000

/**
 * 所有測試聯盟的 league_id（30 秒快取）。
 *   預設：讀取失敗時當作沒有（既有呼叫端的行為，不要改）。
 *   { strict: true }：讀取失敗時丟出錯誤。給「不確定是不是測試聯盟就不能放行」的呼叫端用，
 *   例如玩家積分排行（#484）：測試聯盟不計分，查詢失敗時若當成一般聯盟，會把測試聯盟的積分回傳出去。
 */
export async function getTestLeagueIds({ strict = false } = {}) {
  if (testCache && Date.now() - testCache.at < TTL) return testCache.ids
  const { data, error } = await supabaseAdmin.from('test_league').select('league_id')
  if (error && strict) throw error
  const ids = new Set(error ? [] : (data || []).map((r) => r.league_id))
  if (!error) testCache = { ids, at: Date.now() }
  return ids
}
export const clearTestLeagueCache = () => { testCache = null }

export async function isTestLeague(leagueId, opts) {
  return (await getTestLeagueIds(opts)).has(leagueId)
}
