import 'server-only'
// 測試聯盟清單（test_league 資料表）。只依賴 supabaseAdmin，不依賴登入身分，
// 所以 auth.js 可以靜態 import 它；與登入身分有關的可見範圍判斷留在 testData.js（它 re-export 這裡的函式，維持相容）。
import supabaseAdmin from '@/lib/server/supabaseAdmin'

let testCache = null // { ids:Set, at }
const TTL = 30_000

/** 所有測試聯盟的 league_id（30 秒快取；讀取失敗時當作沒有） */
export async function getTestLeagueIds() {
  if (testCache && Date.now() - testCache.at < TTL) return testCache.ids
  const { data, error } = await supabaseAdmin.from('test_league').select('league_id')
  const ids = new Set(error ? [] : (data || []).map((r) => r.league_id))
  if (!error) testCache = { ids, at: Date.now() }
  return ids
}
export const clearTestLeagueCache = () => { testCache = null }

export async function isTestLeague(leagueId) {
  return (await getTestLeagueIds()).has(leagueId)
}
