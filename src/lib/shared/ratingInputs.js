// 玩家積分（issue #484 PR 4b-2）：把資料庫讀出來的列（每週球隊成績、聯盟設定、聯盟成員）整理成 replay 要的「實力分提供者」。
// 純函式：不碰資料庫、不讀時間。公式全在 ratingSkill.js 與 rating.js，這裡只做「資料列 → 輸入形狀」的搬運：
//   v_weekly_manager_stats 的列 ＋ league_settings.roster_positions（先發名額）＋ league_members（聯盟隊數、LSI 成員）
//   → computeWeeklyP → skillProvider（replay 的 skill 參數）
// 結算服務（src/lib/server/domains/rating/service.js）與離線驗證腳本共用這一份，避免兩邊各寫一套。

import { STANDARD_CATEGORIES, computeWeeklyP, skillProvider, startingSlots } from './ratingSkill.js'

// 積分自 2027 賽季起算：週起始日早於這天的球隊週一律不採信（實力分的賽季邊界，與 RATING_EPOCH_DATE 同一天）。
// 這是「賽季第一個週起始日」的下限而不是精確日期：2027 賽季開季前要確認它（季前檢查 #498）；之後每個賽季開始時往後調。
export const RATING_SEASON_START = '2027-01-01'

// 實力分只採用「有對戰的週」：regular_season 與 playoffs（#501，與 #488 的前置確認完全一致）。
// v_weekly_manager_stats 還有 preparation（沒有對戰的備戰週，2026 賽季約 500 列）與 makeup（補賽週，6 列）：球隊在那幾週仍在管理陣容、
// 成績也是真的，但 #488 的校正（迴歸、門檻、池的大小）從來沒有用這兩種週驗證過；離線重放兩種做法的最終戰績分最大只差 3.13 分，
// 所以選「與驗證過的資料一致」，刻意不納入。repo 在查詢條件就篩掉（少讀資料），這裡再防禦一次（沒有 week_type 欄位的列照舊採用）。
export const RATING_WEEK_TYPES = Object.freeze(['regular_season', 'playoffs'])

// 實力分要從 v_weekly_manager_stats 讀的欄位：身分與週別、活躍／比率門檻用的 b_pa、b_ab、p_outs，加上標準類別
export const WEEKLY_STAT_COLUMNS = Object.freeze([
  'league_id', 'manager_id', 'week_start', 'week_end', 'week_type', 'b_pa', 'b_ab', 'p_outs',
  ...new Set([...STANDARD_CATEGORIES.batter, ...STANDARD_CATEGORIES.pitcher]),
])

const dateOf = (v) => (v === null || v === undefined ? null : String(v).slice(0, 10))
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * weeklyRows      v_weekly_manager_stats 的列（欄位見 WEEKLY_STAT_COLUMNS）
 * leagueSettings  [{ league_id, roster_positions }]
 * leagueMembers   [{ league_id, manager_id }]（目前的聯盟成員；聯盟隊數＝成員數，與 #488 腳本相同）
 * testLeagueIds   要排除的測試聯盟（Set 或陣列）
 * seasonStart     週起始日下限（預設 RATING_SEASON_START）
 * opts            ratingSkill.js 的選項（可覆寫標準類別、門檻、護欄範圍、視窗…）
 * 回傳 { provider, leagueMembers, weekly: { outOfRange, stats }, inputs: { teamWeeks, leagues, members } }
 *   provider 直接傳給 replay(matchups, { skill: provider })；weekly 是 computeWeeklyP 的觀測資料（寫進 cron_business_runs 用）。
 */
export function buildSkillInputs({ weeklyRows, leagueSettings, leagueMembers, testLeagueIds, seasonStart = RATING_SEASON_START, opts }) {
  const excluded = testLeagueIds instanceof Set ? testLeagueIds : new Set(testLeagueIds || [])

  // 測試聯盟有兩處排除：這裡（成員：不進聯盟隊數與 LSI 的成員名單）與下面（每週成績：不進球隊週的池）。
  // 兩處互為備援——只拿掉其中一處，replay 的結果不會變（沒有成員就沒有聯盟隊數，那些球隊週整隊中性；成績排除了成員名單也不會被讀到），
  // 行為都正確，所以兩處各自有獨立的測試（tests/rating-settle-skill.test.mjs「測試聯盟的兩處排除各自生效」）。
  const membersByLeague = new Map()
  for (const m of leagueMembers || []) {
    if (excluded.has(m.league_id)) continue
    if (!membersByLeague.has(m.league_id)) membersByLeague.set(m.league_id, new Set())
    membersByLeague.get(m.league_id).add(m.manager_id)
  }
  const members = new Map([...membersByLeague].sort((a, b) => byId(a[0], b[0])).map(([id, set]) => [id, [...set].sort(byId)]))

  const slotsByLeague = new Map()
  for (const s of leagueSettings || []) slotsByLeague.set(s.league_id, startingSlots(s.roster_positions))

  const teamWeeks = []
  for (const r of weeklyRows || []) {
    if (excluded.has(r.league_id)) continue // 測試聯盟的第二處排除（見上面的說明）
    if (r.week_type !== undefined && r.week_type !== null && !RATING_WEEK_TYPES.includes(r.week_type)) continue
    const weekStart = dateOf(r.week_start)
    if (!weekStart || (seasonStart && weekStart < seasonStart)) continue
    teamWeeks.push({
      manager_id: r.manager_id,
      league_id: r.league_id,
      week_start: weekStart,
      week_end: dateOf(r.week_end) ?? undefined,
      stats: r,
      // 聯盟設定或成員不見時給 undefined：該聯盟的球隊週整隊（或該邊）視為中性，不丟例外
      startingSlots: slotsByLeague.get(r.league_id),
      leagueSize: membersByLeague.get(r.league_id)?.size,
    })
  }

  const weekly = computeWeeklyP(teamWeeks, opts)
  const provider = skillProvider({ managerWeeks: weekly.managerWeeks, leagueMembers: members, seasonStart }, opts)
  return {
    provider,
    leagueMembers: members,
    weekly: { outOfRange: weekly.outOfRange, stats: weekly.stats },
    inputs: { teamWeeks: teamWeeks.length, leagues: slotsByLeague.size, members: [...members.values()].reduce((s, l) => s + l.length, 0) },
  }
}

/**
 * replay 結果的實力分／拉回統計（寫進 cron_business_runs 的 detail 與 route 回應用）
 * rows 是 replay().rows；provider 是 buildSkillInputs 的 provider。
 * 回傳 { skillPlayers（最後一個結算日有實力分的玩家數）, pulled（被拉回的次數，每位玩家每個日曆週最多一次）, meanAbsPull（平均絕對拉回量） }
 */
export function skillRunStats(rows, provider) {
  let lastBatch = null
  let pulled = 0
  let absSum = 0
  for (const r of rows) {
    if (lastBatch === null || r.batchDate > lastBatch) lastBatch = r.batchDate
    if (r.anchorPull) {
      pulled++
      absSum += Math.abs(r.anchorPull)
    }
  }
  return {
    skillPlayers: lastBatch ? provider.at(lastBatch).size : 0,
    pulled,
    meanAbsPull: pulled ? absSum / pulled : 0,
  }
}
