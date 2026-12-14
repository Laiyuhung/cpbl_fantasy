import 'server-only'
// 測試資料的可見範圍：只有「測試聯盟」的成員與網站管理員看得到，其他人（一般玩家、公開頁、全站統計）都看不到。
//
// ① 測試聯盟：test_league 資料表（league_id 一列）。標成測試聯盟後：
//      · 不計入球員持有率（rosterPercentage 已處理）、不出現在公開聯盟列表、不能公開加入（只能邀請）
//      · 歷史賽季也標成「測試聯盟」（history.js 早就讀這張表）
//    後台「聯盟監控」每個聯盟有切換開關；模擬賽季產生器 sim_season_generate.sql 會自動標上。
// ② 模擬賽季資料（supabase/sim 產生）：
//      · 假賽程 cpbl_schedule：remark = 'SIM_SEASON'（game_no 9001 起）
//      · 假成績 batting_stats／pitching_stats：game_date 落在 2026-12-01～2027-01-31（休賽季，不會有真實比賽）
//    全站性的讀取（球員列表、近期成績、賽程、首頁）只有網站管理員會讀到這些，其他人一律排除。
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import { SIM_REMARK } from '@/lib/shared/cpblScheduleTables'

export const SIM_STATS_FROM = '2026-12-01'
export const SIM_STATS_TO = '2027-01-31'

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

/** 現在登入的人是不是這個聯盟的成員 */
async function viewerIsMember(leagueId) {
  const userId = await getSessionUserId()
  if (!userId) return false
  const { data } = await supabaseAdmin.from('league_members').select('manager_id').eq('league_id', leagueId).eq('manager_id', userId).maybeSingle()
  return Boolean(data)
}

/** 現在登入的人是不是網站管理員 */
export async function viewerIsSiteAdmin() {
  const userId = await getSessionUserId()
  if (!userId) return false
  return isSiteAdmin(userId).catch(() => false)
}

/**
 * 這次請求看得到模擬賽季資料嗎？
 *   · 全站性的請求（沒有聯盟脈絡）：只有網站管理員
 *   · 在某個聯盟裡的請求（帶 leagueId）：該聯盟是測試聯盟且請求者是成員、或請求者是網站管理員
 */
// anonymous：把檢視者當成一般玩家（內部呼叫用；只會減少看得到的資料，所以可以放在網址參數 ?hide_test=1）
export async function viewerSeesTestData(leagueId = null, { anonymous = false } = {}) {
  // 測試聯盟的模擬資料：只有該聯盟的成員或網站管理員看得到（league_id 是請求帶來的，不能只憑 id 就放行；#180）
  if (leagueId && (await isTestLeague(leagueId))) {
    if (await viewerIsMember(leagueId)) return true
  }
  if (anonymous) return false
  return viewerIsSiteAdmin()
}

/** 模擬成績的日期窗口不包含在查詢內：query 是 supabase 查詢，col 是日期欄位名稱（預設 game_date） */
export const withoutSimStats = (query, col = 'game_date') => query.or(`${col}.lt.${SIM_STATS_FROM},${col}.gt.${SIM_STATS_TO}`)

/** 排除模擬假賽程（cpbl_schedule.remark = SIM_SEASON；remark 可能是 null） */
export const withoutSimSchedule = (query) => query.or(`remark.is.null,remark.neq.${SIM_REMARK}`)

/** 一次拿到這次請求要用的過濾器：看不到測試資料的人，賽程／成績查詢會自動排除模擬資料 */
export async function testDataFilters(leagueId = null, opts = {}) {
  const sees = await viewerSeesTestData(leagueId, opts)
  return {
    sees,
    sched: (q) => (sees ? q : withoutSimSchedule(q)),
    stats: (q, col = 'game_date') => (sees ? q : withoutSimStats(q, col)),
  }
}
