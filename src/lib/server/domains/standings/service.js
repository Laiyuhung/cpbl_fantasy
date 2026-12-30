import 'server-only'
import { ApiError } from '@/lib/shared/apiError'
import { getRankedList, getTeamRankings } from './playerRanks'
import { DRAFT_STAT_WINDOW } from '@/lib/shared/draftConfig'
import { RANK_TIME_WINDOWS } from '@/lib/shared/season'
import { friendlyError } from '@/lib/shared/apiError'
import { normalizeLeagueSettings } from '@/lib/shared/leagueSettings'
import { computeClinched, matchupUnit, playoffSpots } from '@/lib/shared/clinchPlayoffs'
import * as repo from './repo'
import { addStandingsTieNotes, addPlayoffTieReasons } from './tieNotes'

// 聯盟排名、即時排名、最終排名、季後賽、球員排行、對戰紀錄、隊伍鎖定。
// 呼叫端（route）已經確認身分與角色；錯誤丟 ApiError（訊息與狀態碼和原本的 route 相同）。

const fail500 = (label, error, message) => {
  console.error(`Error fetching ${label}:`, error)
  return new ApiError(500, message)
}

export async function getStandings(leagueId) {
  const { data: standings, error } = await repo.listStandings(leagueId)
  if (error) throw fail500('standings', error, '讀取排名失敗')

  const { data: waiverPriorities, error: waiverError } = await repo.listWaiverPriority(leagueId)
  if (waiverError) console.error('Error fetching waiver priority:', waiverError) // 不讓整個請求失敗，只記錄

  const clinchedIds = await getClinchedManagerIds(leagueId, { standings }) // 已確定晉級季後賽的人（傳入已讀到的排名，避免重複查）
  const withNotes = await addStandingsTieNotes(leagueId, standings, 'official') // 同分時誰前誰後的原因
  return {
    standings: withNotes.map((team) => {
      const waiver = waiverPriorities?.find((w) => w.manager_id === team.manager_id)
      return { ...team, waiver_rank: waiver ? waiver.rank : '-', clinched_playoffs: clinchedIds.has(team.manager_id) }
    }),
  }
}

export async function getLiveStandings(leagueId) {
  const { data, error } = await repo.listLiveStandings(leagueId)
  if (error) throw fail500('live standings', error, '讀取即時排名失敗')
  return { standings: await addStandingsTieNotes(leagueId, data || [], 'live'), timestamp: new Date().toISOString() }
}

export async function getFinalStandings(leagueId) {
  const { data, error } = await repo.listFinalStandings(leagueId)
  if (error) throw fail500('final standings', error, '讀取最終排名失敗')
  return { finalStandings: data }
}

// 整份取代某個聯盟的最終名次（後台手動設定用）。rows: [{ manager_id, rank }]，呼叫端已檢查格式與權限。
export async function replaceFinalStandings(leagueId, rows) {
  const { error: deleteError } = await repo.deleteFinalStandings(leagueId)
  if (deleteError) {
    console.error('Error deleting existing final standings:', deleteError)
    throw new ApiError(500, '清除舊的最終排名失敗')
  }
  const { data, error: insertError } = await repo.insertFinalStandings(rows.map((r) => ({ league_id: leagueId, manager_id: r.manager_id, rank: r.rank })))
  if (insertError) {
    console.error('Error inserting final standings:', insertError)
    throw new ApiError(500, '寫入最終排名失敗')
  }
  return { finalStandings: data }
}

// 總覽頁的季後賽對戰圖用：依對戰 id 取回對戰比分，限定在這個聯盟內
export async function getPlayoffMatchups(leagueId, rawIds) {
  const ids = (rawIds || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200)
  if (ids.length === 0) return { matchups: [] }
  const { data, error } = await repo.listMatchupsByIds(leagueId, ids)
  if (error) throw new ApiError(500, friendlyError(error))
  return { matchups: data || [] }
}

// 季後賽＋排名賽對戰圖（資料庫函式 playoff_plan：就算還沒開打也有完整賽程）
export async function getPlayoffPlan(leagueId) {
  const { data, error } = await repo.playoffPlan(leagueId)
  if (error) {
    console.error('[playoff-plan] rpc error:', error)
    throw new ApiError(500, '讀取季後賽對戰圖失敗')
  }
  // 比分相同而依平手規則決勝的場次，附上「怎麼判的」
  if (data && Array.isArray(data.nodes)) data.nodes = await addPlayoffTieReasons(leagueId, data.nodes)
  return { plan: data }
}

// 聯盟球員排行榜（原 lib/server/loaders/rankings.js）。呼叫端要先確認讀取權限（requireLeagueReadable）。
// 回傳整包 { success, rankings }（含快取），route 原樣交出；失敗丟 ApiError（/rankings 與 players-bootstrap 共用）。
export async function getPlayerRankings(leagueId, timeWindow) {
  if (!RANK_TIME_WINDOWS.includes(timeWindow)) throw new ApiError(400, 'time_window 不在支援的範圍內')
  if (!leagueId) throw new ApiError(400, '缺少聯盟編號')
  try {
    return { success: true, rankings: await getRankedList(leagueId, timeWindow) }
  } catch (error) {
    if (error?.status === 404) throw new ApiError(404, '找不到設定')
    console.error('Server error:', error)
    throw new ApiError(500, friendlyError(error))
  }
}

const ALLOWED_WINDOWS = new Set(RANK_TIME_WINDOWS.filter((w) => w.includes('Season') || w.includes('Spring Training')))

// 玩家（隊伍）排名：每位玩家已選球員的各項 Z 分數加總，與其他玩家比較。
export async function getManagerRankings(leagueId, timeWindow) {
  const window = timeWindow || DRAFT_STAT_WINDOW
  if (!ALLOWED_WINDOWS.has(window)) throw new ApiError(400, '不支援的數據區間')
  try {
    return await getTeamRankings(leagueId, window)
  } catch (error) {
    if (error?.status === 404) throw new ApiError(404, '找不到聯盟設定')
    throw error
  }
}

export async function getRecordBook(leagueId) {
  const [settingsRes, scheduleRes, membersRes] = await Promise.all([
    repo.findRecordBookSettings(leagueId), repo.listScheduleWeeks(leagueId), repo.listMembersWithNames(leagueId),
  ])
  if (settingsRes.error) throw new ApiError(500, '讀取聯盟設定失敗')
  if (scheduleRes.error) throw new ApiError(500, '讀取聯盟賽程失敗')
  if (membersRes.error) throw new ApiError(500, '讀取聯盟成員失敗')

  const schedule = (scheduleRes.data || []).filter((week) => week.week_type === 'regular_season')
  const weekNumbers = schedule.map((week) => week.week_number)
  let matchups = []
  let weeklyStats = []
  if (weekNumbers.length > 0) {
    const [matchupsRes, weeklyStatsRes] = await Promise.all([
      repo.listMatchupsInWeeks(leagueId, weekNumbers), repo.listWeeklyManagerStats(leagueId, weekNumbers),
    ])
    if (matchupsRes.error) throw new ApiError(500, '讀取聯盟對戰失敗')
    if (weeklyStatsRes.error) throw new ApiError(500, '讀取每週數據失敗')
    matchups = matchupsRes.data || []
    weeklyStats = weeklyStatsRes.data || []
  }
  const s = settingsRes.data
  return {
    schedule,
    availableWeeks: weekNumbers,
    matchups,
    weeklyStats,
    members: membersRes.data || [],
    settings: {
      league_name: s?.league_name || '',
      scoring_type: s?.scoring_type || '',
      batter_categories: s?.batter_stat_categories || [],
      pitcher_categories: s?.pitcher_stat_categories || [],
      min_innings_pitched_per_week: s?.min_innings_pitched_per_week || 0,
    },
  }
}

// 鎖定／解除鎖定隊伍名單（只有選秀前）。呼叫者已確認是聯盟管理員／共同管理員。
export async function setTeamsFinalized(leagueId, userId, isFinalized) {
  const { data: status, error: statusError } = await repo.findLeagueStatus(leagueId)
  if (statusError || !status) throw new ApiError(500, '無法確認聯盟狀態，請稍後再試')
  if (status.status !== 'pre-draft') throw new ApiError(400, '只有選秀前（pre-draft）才能鎖定或解除鎖定隊伍')

  if (isFinalized) {
    const { data: result, error } = await repo.finalizeTeamsRpc(leagueId, userId)
    if (error) {
      console.error('Error finalizing league teams:', error)
      throw new ApiError(500, '鎖定隊伍失敗，請稍後再試')
    }
    if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '鎖定隊伍失敗，請稍後再試')
    // 已經鎖定過了（重複按、或另一個視窗已經鎖定）→ 目標狀態已達成，當作成功
    if (result.alreadyFinalized) return { alreadyFinalized: true, message: '隊伍已經是鎖定狀態' }
    return { data: result.record, message: '隊伍已鎖定' }
  }

  // 解除鎖定：資料庫 unfinalize_league_teams 取 league_join 鎖（與鎖定、加入、退出、產生籤表同一把），鎖內重查狀態與「沒有籤表」（#503 P2）。
  // 已經產生選秀順序就不能再解除（以前只有畫面隱藏開關，直接呼叫 API 會留下「已解除鎖定但有籤表」，之後成員一變就和籤表對不上）。
  const { data: result, error } = await repo.unfinalizeTeamsRpc(leagueId, userId)
  if (error && isMissingFunction(error)) return unfinalizeWithoutRpc(leagueId)
  if (error) {
    console.error('Error unfinalizing league teams:', error)
    throw new ApiError(500, '解除鎖定失敗，請稍後再試')
  }
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '解除鎖定失敗，請稍後再試', result?.code ? { code: result.code } : undefined)
  if (result.alreadyUnfinalized) return { alreadyUnfinalized: true, message: '隊伍本來就沒有鎖定' }
  return { message: '隊伍已解除鎖定' }
}

// 資料庫函式不存在：PostgREST 回 PGRST202，Postgres 直接回 42883
const isMissingFunction = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883')

// migration 20270178 還沒套用時的退回路徑：網站端先檢查有沒有籤表再刪（不在同一把鎖內，套用 migration 後就不會走到這裡）
async function unfinalizeWithoutRpc(leagueId) {
  const { count, error: countError } = await repo.countDraftPicks(leagueId)
  if (countError) {
    console.error('Error counting draft picks:', countError)
    throw new ApiError(500, '解除鎖定失敗，請稍後再試')
  }
  if (count > 0) throw new ApiError(409, '已經產生選秀順序，不能再解除鎖定隊伍', { code: 'DRAFT_EXISTS' })
  const { error } = await repo.deleteFinalized(leagueId)
  if (error) {
    console.error('Error deleting finalized status:', error)
    throw new ApiError(500, '解除鎖定失敗，請稍後再試')
  }
  return { message: '隊伍已解除鎖定' }
}

// ── 確定晉級季後賽（原 lib/server/clinchedPlayoffs.js）──
// 只有例行賽進行中（in season）與季後賽期間（playoffs）才標示；選秀前、已結束的聯盟不標。
const SHOWN_STATUSES = new Set(['in season', 'playoffs'])

/**
 * 回傳已確定晉級季後賽的 manager_id 集合（只看結算戰績）。
 * standings：v_league_standings 的列。league／status 已經查過的話傳進來省下查詢。
 */
export async function getClinchedManagerIds(leagueId, { standings, league = null, status = null } = {}) {
  try {
    if (!standings || standings.length === 0) return new Set()

    const [settings, st] = await Promise.all([
      league ? { data: league } : repo.findClinchSettings(leagueId),
      status ? { data: { status } } : repo.findLeagueStatusMaybe(leagueId),
    ])
    const s = settings.data
    if (!s || !SHOWN_STATUSES.has(st.data?.status)) return new Set()

    const spots = playoffSpots(s.playoffs)
    if (!spots || spots >= standings.length) return new Set()

    const { data: matchups, error } = await repo.listRegularSeasonMatchups(leagueId)
    if (error || !matchups) return new Set()

    // 設定裡沒有類別清單時，用任一場對戰的類別總數（比分＋和局類別）當單位
    const fallbackCategories = matchups.reduce((m, r) => Math.max(m, (Number(r.score_a) || 0) + (Number(r.score_b) || 0) + (Number(r.tie_categories_count) || 0)), 0)
    const unit = matchupUnit({ scoringType: s.scoring_type, batterCategories: s.batter_stat_categories, pitcherCategories: s.pitcher_stat_categories, fallbackCategories })
    return computeClinched({ standings, matchups, spots, unit })
  } catch (e) {
    console.error('[clinchedPlayoffs]', e)
    return new Set() // 算不出來就不標示，不影響戰績表
  }
}

// ── 淘汰鎖定（原 lib/server/checkEliminated.js）──
/**
 * 檢查玩家是否被淘汰並且聯盟鎖定淘汰球隊
 * @param {string} leagueId - 聯盟 ID
 * @param {string} managerId - 玩家 ID
 * @returns {Promise<{isEliminated: boolean, reason: string|null}>}
 */
export async function checkEliminatedStatus(leagueId, managerId) {
  try {
    // 1. 檢查聯盟設定 lock_eliminated_teams
    const { data: settings, error: settingsError } = await repo.findLockEliminatedSetting(leagueId)

    if (settingsError) {
      console.error('Error fetching league settings:', settingsError)
      return { isEliminated: false, reason: null }
    }

    const lockEliminated = normalizeLeagueSettings(settings).lockEliminatedTeams

    if (!lockEliminated) {
      return { isEliminated: false, reason: null }
    }

    // 2. 檢查玩家是否在 eliminated 表中
    const { data: eliminatedRecord, error: eliminatedError } = await repo.findEliminatedRecord(leagueId, managerId)

    if (eliminatedError) {
      console.error('Error checking eliminated status:', eliminatedError)
      return { isEliminated: false, reason: null }
    }

    if (eliminatedRecord) {
      return {
        isEliminated: true,
        reason: '這支隊伍已被淘汰，不能進行異動',
      }
    }

    return { isEliminated: false, reason: null }
  } catch (error) {
    console.error('Error in checkEliminatedStatus:', error)
    return { isEliminated: false, reason: null }
  }
}
