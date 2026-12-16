import 'server-only'
import { testDataFilters } from '@/lib/server/testData'
import { loadBoxscoreRows } from '@/lib/server/boxscoreRows'
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams'
import { ApiError } from '@/lib/shared/apiError'
import { FANTASY_POINTS_SCORING_TYPE, calculateFantasyPoints } from '@/lib/shared/fantasyPoints'
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import { columnsWithDecimals } from '@/lib/shared/statCategories'
import * as repo from './repo'

// 對戰的業務規則（唯讀）。呼叫端（route 的 withApi access: 'leagueMember'）已確認是聯盟成員。

const EMPTY_WEIGHTS = { batter: {}, pitcher: {} }
const dateOrToday = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : taiwanToday())

/** 某一週的對戰原始列 */
export async function getWeekMatchups(leagueId, week) {
  if (!week) throw new ApiError(400, '請提供週次')
  const { data: matchups, error } = await repo.listMatchupsOfWeek(leagueId, week)
  if (error) {
    console.error('Error fetching matchups:', error)
    throw new ApiError(500, '讀取對戰失敗')
  }
  return { matchups }
}

/** /roster 頁首「本週對戰」：登入者在某一天所屬那一週的對戰（只有自己這一場） */
export async function getMyMatchup(leagueId, userId, dateParam) {
  const date = dateOrToday(dateParam)
  const { row: week } = await repo.findWeek(leagueId, date)
  if (!week) return { week: null, matchup: null, settings: null }

  const [matchupRes, settingsRes] = await Promise.all([
    repo.getMatchupOfManager(leagueId, week.week_number, userId),
    repo.getSettings(leagueId, 'scoring_type, batter_stat_categories, pitcher_stat_categories'),
  ])
  if (matchupRes.error) throw new Error(matchupRes.error.message)
  const m = matchupRes.data
  if (!m || !m.manager_id_b) return { week, matchup: null, settings: null }

  const category_weights = settingsRes.data?.scoring_type === FANTASY_POINTS_SCORING_TYPE
    ? await repo.loadWeights(leagueId)
    : EMPTY_WEIGHTS

  const [statsRes, membersRes] = await Promise.all([
    repo.listWeeklyManagerStats(leagueId, week.week_number, [m.manager_id_a, m.manager_id_b]),
    repo.listNicknames(leagueId, [m.manager_id_a, m.manager_id_b]),
  ])
  const stats = Object.fromEntries((statsRes.data || []).map((r) => [r.manager_id, r]))
  const nick = Object.fromEntries((membersRes.data || []).map((r) => [r.manager_id, r.nickname]))
  const empty = {}

  return {
    week,
    matchup: {
      id: m.id, score_a: m.score_a, score_b: m.score_b,
      manager1_id: m.manager_id_a, manager2_id: m.manager_id_b,
      manager1: { nickname: nick[m.manager_id_a] || '—' }, manager2: { nickname: nick[m.manager_id_b] || '—' },
      manager1_stats: stats[m.manager_id_a] || empty, manager2_stats: stats[m.manager_id_b] || empty,
    },
    settings: {
      scoring_type: settingsRes.data?.scoring_type,
      batter_categories: settingsRes.data?.batter_stat_categories || [],
      pitcher_categories: settingsRes.data?.pitcher_stat_categories || [],
      category_weights,
    },
  }
}

const BAT_COLS = 'player_id, at_bats, runs, hits, rbis, doubles, triples, home_runs, walks, ibb, hbp, strikeouts, sacrifice_bunts, sacrifice_flies, stolen_bases, caught_stealing, double_plays, errors'
const PIT_COLS = 'player_id, innings_pitched, batters_faced, pitches_thrown, hits_allowed, home_runs_allowed, walks, ibb, hbp, strikeouts, runs_allowed, earned_runs, errors, record, position, complete_game'

/**
 * 對戰頁「官網數據」模式要的「今天」原料（不在伺服器算對戰）：
 *   roster 今天各經理人先發位置的球員；box 今天爬官網的逐局資料；recorded 今天已登錄的成績（前端用「官網 − 已登錄」避免重複計入）
 */
export async function getTodayBox(leagueId, dateParam) {
  const date = dateOrToday(dateParam)
  const f = await testDataFilters(leagueId)
  const [rosterRes, box, batRes, pitRes] = await Promise.all([
    repo.listStarters(leagueId, date),
    loadBoxscoreRows(date),
    repo.listRecordedStats(f, 'batting_stats', BAT_COLS, date),
    repo.listRecordedStats(f, 'pitching_stats', PIT_COLS, date),
  ])
  for (const r of [rosterRes, batRes, pitRes]) if (r.error) throw new Error(r.error.message)

  const rosterRows = rosterRes.data || []
  const ids = [...new Set(rosterRows.map((r) => r.player_id))]
  const { data: players, error: playersError } = ids.length ? await repo.listPlayersWithRole(ids) : { data: [], error: null }
  if (playersError) throw new Error(playersError.message)
  const info = new Map((players || []).map((p) => [p.player_id, p]))

  const roster = { batter: [], pitcher: [] }
  for (const r of rosterRows) {
    const p = info.get(r.player_id)
    if (!p) continue
    ;(p.batter_or_pitcher === 'pitcher' ? roster.pitcher : roster.batter)
      .push({ manager_id: r.manager_id, player_id: r.player_id, player_name: p.name, player_team: p.team })
  }

  return {
    date,
    roster,
    box: { batting: box.batting, pitching: box.pitching },
    recorded: { batting: batRes.data || [], pitching: pitRes.data || [] },
  }
}

async function loadScheduleOrFail(leagueId) {
  const { data, error } = await repo.listSchedule(leagueId)
  if (error) {
    console.error('Error fetching schedule:', error)
    throw new ApiError(500, '讀取聯盟賽程失敗')
  }
  return data || []
}

/** 對戰頁主資料：某一週所有對戰（含雙方數據、戰績、設定）；沒給週次時一併回賽程與預設週次；metaOnly 只回賽程 */
export async function getWeekStats(leagueId, week, { metaOnly = false } = {}) {
  let schedule = []
  let selectedWeek = week

  if (!selectedWeek) {
    schedule = await loadScheduleOrFail(leagueId)
    selectedWeek = String(getCurrentWeekFromSchedule(schedule))
  }

  if (metaOnly) {
    if (schedule.length === 0) {
      schedule = await loadScheduleOrFail(leagueId)
      if (!selectedWeek) selectedWeek = String(getCurrentWeekFromSchedule(schedule))
    }
    return { selectedWeek: String(selectedWeek || ''), availableWeeks: schedule.map((w) => w.week_number), schedule }
  }

  // 設定、對戰、每週數據、成員、戰績彼此不相依，同時查詢。
  // 已封存的賽季：各類別的勝負與得分是固定資料，不再用數據即時比較
  const [archivedRes, categoriesRes] = await Promise.all([
    repo.getArchived(leagueId),
    repo.listArchivedCategories(leagueId, selectedWeek),
  ])
  const isArchived = !!archivedRes.data
  const categoriesByMatchup = {}
  if (isArchived && !categoriesRes.error) {
    ;(categoriesRes.data || []).forEach((r) => { (categoriesByMatchup[r.matchup_id] ||= []).push(r) })
  }

  const [settingsRes, matchupsRes, statsRes, membersRes, standingsRes] = await Promise.all([
    repo.getSettings(leagueId, 'scoring_type, batter_stat_categories, pitcher_stat_categories, min_innings_pitched_per_week'),
    repo.listMatchupsOfWeek(leagueId, selectedWeek),
    repo.listWeeklyManagerStats(leagueId, selectedWeek),
    repo.listMembersWithNames(leagueId),
    repo.listStandingsRecords(leagueId),
  ])

  const { data: settings, error: settingsError } = settingsRes
  if (settingsError) {
    console.error('Error fetching league settings:', settingsError)
    throw new ApiError(500, '讀取聯盟設定失敗')
  }

  const categoryWeights = settings.scoring_type === FANTASY_POINTS_SCORING_TYPE ? await repo.loadWeights(leagueId) : EMPTY_WEIGHTS

  const { data: matchups, error: matchupsError } = matchupsRes
  if (matchupsError) {
    console.error('Error fetching matchups:', matchupsError)
    throw new ApiError(500, '讀取對戰失敗')
  }

  const { data: stats, error: statsError } = statsRes
  if (statsError) {
    console.error('Error fetching stats:', statsError)
    throw new ApiError(500, '讀取數據失敗')
  }

  const statsMap = {}
  if (stats) stats.forEach((stat) => { statsMap[stat.manager_id] = stat })

  const enrichedMatchups = matchups.map((match) => {
    const manager1Id = match.manager_id_a || match.manager1_id || match.manager_id_1 || match.team_a_id
    const manager2Id = match.manager_id_b || match.manager2_id || match.manager_id_2 || match.team_b_id
    const stats1 = formatStats(statsMap[manager1Id] || generateEmptyStats())
    const stats2 = formatStats(statsMap[manager2Id] || generateEmptyStats())
    return {
      ...match,
      manager1_stats: stats1,
      manager2_stats: stats2,
      manager1_id: manager1Id,
      manager2_id: manager2Id,
      ...(isArchived ? { category_results: categoriesByMatchup[match.id] || [] } : {}),
    }
  })

  // 玩家名稱（取自上面一次查回的全聯盟成員）
  const managersMap = {}
  if (!membersRes.error && membersRes.data) {
    membersRes.data.forEach((m) => { managersMap[m.manager_id] = { nickname: m.nickname, name: m.managers?.name || '' } })
  } else if (membersRes.error) {
    console.error('Error fetching league members:', membersRes.error)
  }

  const { data: standingsData, error: standingsError } = standingsRes
  const recordsMap = {}
  if (standingsData && !standingsError) standingsData.forEach((s) => { recordsMap[s.manager_id] = `${s.wins}-${s.losses}-${s.ties}` })

  const side = (id, fallbackName) => {
    const d = managersMap[id]
    return d
      ? { nickname: d.nickname || 'Unknown', team_name: d.name || fallbackName, record: recordsMap[id] || '0-0-0' }
      : { nickname: 'Unknown', team_name: fallbackName, record: '0-0-0' }
  }
  const finalMatchups = enrichedMatchups.map((m) => ({ ...m, manager1: side(m.manager1_id, 'Team A'), manager2: side(m.manager2_id, 'Team B') }))

  const payload = {
    ...(isArchived ? { archived: true, archived_season: archivedRes.data.season } : {}),
    matchups: finalMatchups,
    settings: {
      batter_categories: settings.batter_stat_categories,
      pitcher_categories: settings.pitcher_stat_categories,
      scoring_type: settings.scoring_type,
      min_innings_pitched_per_week: settings.min_innings_pitched_per_week,
      category_weights: categoryWeights,
    },
  }
  if (!week) {
    payload.schedule = schedule
    payload.availableWeeks = schedule.map((w) => w.week_number)
    payload.selectedWeek = String(selectedWeek)
  }
  return payload
}

/** 某週的球員明細（打擊／投球，含名稱、比賽當天的球隊、Fantasy Points）；managerId 有給只取那位 */
export async function getWeekPlayerStats(leagueId, week, managerId) {
  if (!week) throw new ApiError(400, '缺少必要參數')

  // 已封存的賽季：不保留每日陣容，所以沒有「該週由哪些球員組成」的明細
  const { data: archived } = await repo.getArchived(leagueId, 'league_id')
  if (archived) return { archived: true, batting: [], pitching: [] }

  const { data: leagueSettings } = await repo.getSettings(leagueId, 'scoring_type, batter_stat_categories, pitcher_stat_categories')
  const isFp = leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE
  const categoryWeights = isFp ? await repo.loadWeights(leagueId) : EMPTY_WEIGHTS

  const weekNumber = parseInt(week)
  const [battingResult, pitchingResult] = await Promise.all([
    repo.listWeeklyPlayerStats('v_weekly_league_batting_stats', leagueId, weekNumber, managerId),
    repo.listWeeklyPlayerStats('v_weekly_league_pitching_stats', leagueId, weekNumber, managerId),
  ])
  if (battingResult.error) { console.error('Batting stats error:', battingResult.error); throw battingResult.error }
  if (pitchingResult.error) { console.error('Pitching stats error:', pitchingResult.error); throw pitchingResult.error }

  const allPlayerIds = [...new Set([...battingResult.data, ...pitchingResult.data].map((s) => s.player_id).filter(Boolean))]
  const playerMap = {}
  if (allPlayerIds.length > 0) {
    const { data: players, error: playersError } = await repo.listPlayersBasic(allPlayerIds)
    if (!playersError && players) players.forEach((p) => { playerMap[p.player_id] = p })
  }

  // 每筆數據顯示「那場比賽當天」的球隊（轉隊前的數據仍是原球隊）
  const teamHistory = await getTeamHistory()
  const teamOfStat = (stat) => teamOn(teamHistory, stat.player_id, stat.game_date, playerMap[stat.player_id]?.team) || ''

  const batting = battingResult.data.map((stat) => ({
    ...stat,
    player_name: playerMap[stat.player_id]?.name || 'Unknown',
    player_team: teamOfStat(stat),
    fp: isFp ? calculateFantasyPoints(stat, leagueSettings.batter_stat_categories || [], categoryWeights.batter) : null,
  }))

  const pitching = pitchingResult.data.map((stat) => {
    const k = Number(stat.k)
    const bb = Number(stat.bb)
    const normalizedKbb = (Number.isFinite(k) && Number.isFinite(bb) && bb === 0 && k > 0) ? null : stat['k/bb']
    return {
      ...stat,
      'k/bb': normalizedKbb,
      player_name: playerMap[stat.player_id]?.name || 'Unknown',
      player_team: teamOfStat(stat),
      fp: isFp ? calculateFantasyPoints(stat, leagueSettings.pitcher_stat_categories || [], categoryWeights.pitcher) : null,
    }
  })

  return { batting, pitching }
}

// 格式化統計數據，遵照 v_weekly_manager_stats 的小數點規則
function formatStats(stats) {
  if (!stats) return stats

  // 移除 view 中的 metadata 欄位，只保留統計數據
  const metadataFields = ['league_id', 'week_number', 'manager_id', 'week_type', 'week_start', 'week_end', 'week_label']
  const formatted = { ...stats }
  metadataFields.forEach((field) => { delete formatted[field] })

  // K/BB: BB=0 且 K>0 時以 null 表示無限大，0/0 時返回 0.00
  const pitchingK = Number(formatted.p_k)
  const pitchingBB = Number(formatted.p_bb)
  if (Number.isFinite(pitchingBB) && pitchingBB === 0) {
    if (Number.isFinite(pitchingK) && pitchingK > 0) formatted['p_k/bb'] = null
    else if (Number.isFinite(pitchingK) && pitchingK === 0) formatted['p_k/bb'] = 0.00
  }

  // 小數位數取自 statCategories.js 每個項目的 decimals
  // 3 位小數：AVG、OBP、SLG、OPS、WIN%、OBPA（0 也要格式化成 "0.000"）
  ;columnsWithDecimals(3).forEach((key) => {
    if (formatted[key] !== undefined) formatted[key] = Number(formatted[key] || 0).toFixed(3)
  })

  // 2 位小數：ERA、WHIP、K/9、BB/9、K/BB、H/9；K/BB 為 null 時保持 null（前端顯示 INF）
  ;columnsWithDecimals(2).forEach((key) => {
    if (formatted[key] !== undefined && !(key === 'p_k/bb' && formatted[key] === null)) {
      formatted[key] = Number(formatted[key] || 0).toFixed(2)
    }
  })

  // 投球局數：1 位（9.1 的局.出局寫法）
  columnsWithDecimals(1).forEach((key) => {
    if (formatted[key] !== undefined) formatted[key] = Number(formatted[key] || 0).toFixed(1)
  })
  return formatted
}

function generateEmptyStats() {
  return {
    b_gp: 0, b_pa: 0, b_ab: 0, b_r: 0, b_h: 0, b_1b: 0, b_2b: 0, b_3b: 0, b_hr: 0,
    b_xbh: 0, b_tb: 0, b_rbi: 0, b_bb: 0, b_ibb: 0, b_hbp: 0, b_k: 0, b_sb: 0,
    b_cs: 0, b_sh: 0, b_sf: 0, b_gidp: 0, b_e: 0, b_cyc: 0,
    b_avg: 0, b_obp: 0, b_slg: 0, b_ops: 0,
    p_app: 0, p_gs: 0, p_rapp: 0, p_ip: 0, p_tbf: 0, p_pc: 0,
    p_w: 0, p_l: 0, p_sv: 0, p_hld: 0, p_svhld: 0, p_rw: 0, p_rl: 0,
    p_k: 0, p_bb: 0, p_ibb: 0, p_hbp: 0, p_h: 0, p_hr: 0, p_ra: 0, p_er: 0,
    p_qs: 0, p_cg: 0, p_sho: 0, p_pg: 0, p_nh: 0,
    p_era: 0, p_whip: 0, 'p_k/9': 0, 'p_bb/9': 0, 'p_k/bb': 0, 'p_win%': 0, 'p_h/9': 0, p_obpa: 0,
  }
}
