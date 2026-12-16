import 'server-only'
import { ApiError } from '@/lib/shared/apiError'
import { dateRangeError } from '@/lib/shared/queryInput'
import { cleanPlayerName, formatIpFromOuts, era, whip } from '@/lib/shared/derivedStats'
import { getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { viewerSeesTestData, testDataFilters } from '@/lib/server/testData'
import { clearPlayersListCache, loadPlayersList } from '@/lib/server/loaders/playersList'
import { loadStartingStatus } from '@/lib/server/loaders/startingStatus'
import { loadPlayerStats } from '@/lib/server/loaders/playerStats'
import { loadRecentGames } from '@/lib/server/loaders/recentGames'
import { getStatsSummary as loadStatsSummary } from '@/lib/server/statsSummary'
import { getGameDayStatus as loadGameDayStatus, taiwanDate } from '@/lib/server/gameDayStatus'
import { getPlayerRanks } from '@/lib/server/domains/standings'
import { RANK_TIME_WINDOWS } from '@/lib/shared/season'
import { getOwnershipPeriods } from '@/lib/server/ownershipPeriods'
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams'
import { playerInsertRow } from '@/lib/shared/playerInput'
import * as repo from './repo'

// 球員資料：頭像英文姓、新增球員、區間成績彙總、統計彙總、單一球員的基本資料／詳細視窗／數據／近期比賽、
// 先發名單、比賽日狀態。單日成績（daily-batting／daily-pitching）在 dailyStats.js。
// 快取與計算比較重的部分（球員列表、統計彙總、名次、近期比賽…）仍在 lib/server 的共用模組，這裡只是入口。

export async function getEnglishLastNames() {
  const { data, error } = await repo.listEnglishLastNames()
  if (error) throw error
  const names = {}
  for (const row of data || []) names[row.player_id] = row.english_last_name
  return names
}

export async function addPlayer(body = {}) {
  const { data, error } = await repo.insertPlayer(playerInsertRow(body))
  if (error) throw error
  clearPlayersListCache()
  return data.player_id
}

// 區間成績彙總（陣列，每位 Available 球員一列）。這支不用登入：日期範圍要有上限，不然一個請求就能掃整張成績表。
export async function summarizeStats({ type, from, to } = {}) {
  if (!type || !from || !to) throw new ApiError(400, '缺少必要參數')
  if (type !== 'batter' && type !== 'pitcher') throw new ApiError(400, 'type 必須是 batter 或 pitcher')
  const rangeError = dateRangeError(from, to)
  if (rangeError) throw new ApiError(400, rangeError)

  // 撈可用球員
  const playerList = await repo.listAvailablePlayerNames()

  const filteredPlayers = (playerList || []).filter(p =>
    (p.batter_or_pitcher || '').toLowerCase() === type
  )

  if (filteredPlayers.length === 0) {
    throw new ApiError(400, '找不到符合類型的球員')
  }


  // 用分頁方式撈成績表
  const statsData = await repo.listMajorStats(
    type === 'batter' ? 'batting_stats' : 'pitching_stats',
    from,
    to,
    !(await viewerSeesTestData())
  )

  // 整理 statsData，每一筆加上 cleanName
  const cleanStats = (statsData || []).map(row => ({
    ...row,
    cleanName: cleanPlayerName(row.name || row.player_name)
  }))

  // 依名字分組一次（原本每位球員都 filter 整張表，O(球員數 × 列數)）
  const statsByName = new Map()
  for (const row of cleanStats) {
    if (!statsByName.has(row.cleanName)) statsByName.set(row.cleanName, [])
    statsByName.get(row.cleanName).push(row)
  }

  const result = []

  // 一個一個 player 跑
  for (const player of filteredPlayers) {
    const rawName = player.name
    const playerCleanName = cleanPlayerName(rawName)
    const playerRows = statsByName.get(playerCleanName) || []

    if (playerRows.length === 0) {
      result.push(type === 'batter'
        ? { name: rawName, AB: 0, R: 0, H: 0, HR: 0, RBI: 0, SB: 0, K: 0, GIDP: 0, XBH: 0, TB: 0, BB: 0, HBP: 0, SF: 0, AVG: "0.000", OPS: "0.000" }
        : { name: rawName, W: 0, L: 0, HLD: 0, SV: 0, H: 0, ER: 0, K: 0, BB: 0, QS: 0, IP: "0.0", ERA: "0.00", WHIP: "0.00" }
      )
      continue
    }

    if (type === 'batter') {
      let AB = 0, R = 0, H = 0, HR = 0, RBI = 0, SB = 0, K = 0, GIDP = 0, XBH = 0, TB = 0, BB = 0, HBP = 0, SF = 0
      for (const row of playerRows) {
        AB += row.at_bats || 0
        R += row.runs || 0
        H += row.hits || 0
        HR += row.home_runs || 0
        RBI += row.rbis || 0
        SB += row.stolen_bases || 0
        K += row.strikeouts || 0
        GIDP += row.double_plays || 0
        XBH += (row.doubles || 0) + (row.triples || 0) + (row.home_runs || 0)
        TB += (row.hits - row.doubles - row.triples - row.home_runs || 0)
          + (row.doubles || 0) * 2 + (row.triples || 0) * 3 + (row.home_runs || 0) * 4
        BB += row.walks || 0
        HBP += row.hit_by_pitch || 0
        SF += row.sacrifice_flies || 0
      }
      const OBP_den = AB + BB + HBP + SF
      const OBP = OBP_den ? (H + BB + HBP) / OBP_den : 0
      const SLG = AB ? TB / AB : 0
      const AVG = AB ? H / AB : 0
      result.push({
        name: rawName, AB, R, H, HR, RBI, SB, K, GIDP, XBH, TB, BB, HBP, SF,
        AVG: AVG.toFixed(3),
        OPS: (OBP + SLG).toFixed(3)
      })
    } else {
      let W = 0, L = 0, HLD = 0, SV = 0, H = 0, ER = 0, K = 0, BB = 0, QS = 0, OUT = 0
      for (const row of playerRows) {
        const rawIP = row.innings_pitched || 0
        const outs = Math.floor(rawIP) * 3 + Math.round((rawIP % 1) * 10)
        OUT += outs
        H += row.hits_allowed || 0
        ER += row.earned_runs || 0
        K += row.strikeouts || 0
        BB += row.walks || 0
        if (row.record === 'W') W++
        if (row.record === 'L') L++
        if (row.record === 'H') HLD++
        if (row.record === 'S') SV++
        if (rawIP >= 6 && row.earned_runs <= 3) QS++
      }
      const ERA = era(ER, OUT, { text: true })
      const WHIP = whip(BB, H, OUT, { text: true })

      result.push({
        name: rawName, W, L, HLD, SV, H, ER, K, BB, QS,
        IP: formatIpFromOuts(OUT),
        OUT, // 新增 OUT 欄位
        ERA: ERA,
        WHIP: WHIP
      })
    }
  }
  return result
}

// ───────────── 給其他領域（leagueRead 的 bootstrap）用的讀取 ─────────────
// 球員列表（伺服器快取 15 秒）。回傳球員陣列；失敗丟 ApiError(500)。
export const getPlayersList = (opts) => loadPlayersList(opts)
// 某一天的先發名單：{ lineup_by_player_id, lineup_teams, pitcher_player_ids }；資料庫錯誤原樣丟出
export const getStartingStatus = (date) => loadStartingStatus(date)
// 打者／投手統計彙總（v_batting_summary／v_pitching_summary，伺服器快取 60 秒）；回傳 stats 陣列
export const getStatsSummary = (opts) => loadStatsSummary(opts)

// ───────────── 統計彙總（/api/playerStats/batting-summary、pitching-summary）─────────────
// 不需要登入：time_window 只接受已知的區間、league_id 必須是 uuid，不然每換一個字串就會打一次資料庫、撐大快取（#222）
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function getSummaryStats(type, { timeWindow, leagueId } = {}) {
  if (timeWindow !== undefined && !RANK_TIME_WINDOWS.includes(timeWindow)) throw new ApiError(400, '不支援的時間區間')
  if (leagueId && !UUID_RE.test(leagueId)) throw new ApiError(400, '聯盟編號格式不正確')
  return { stats: await loadStatsSummary({ type, timeWindow, leagueId }) }
}

// ───────────── 單一球員 ─────────────
// 各時間區間的數據（/api/playerStats/player/[id]）：回傳整包 { success, ... }；失敗丟 ApiError
export const getPlayerStats = (playerId, opts) => loadPlayerStats(playerId, opts)
// 近期比賽（/api/playerStats/recent-games）：回傳整包 { success, type, games, ... }；失敗丟 ApiError
export const getRecentGames = (opts) => loadRecentGames(opts)
// 某一天「未上場」與「二軍」名單：{ date, registered_teams, dnp_player_ids, minor_player_ids }（日期省略為台灣今天）
export const getGameDayStatus = (date) => loadGameDayStatus(date || taiwanDate())

// 單一球員加入／Waiver／Drop 前檢查要用的基本資料（/api/league/[id]/player-basic）：
// 身分（洋將）、真實狀態、守位、球隊，以及球員視窗標頭要顯示的今日賽事（game_info）和持有率。
// 呼叫端已確認是聯盟成員。
export async function getPlayerBasic(leagueId, playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員')

  // 守位用共用的 getPositionMap（二刀流以投手為準）。查詢出錯要回 500（不回傳缺守位的資料給加人檢查用），
  // 但「找不到球員」（含格式不對的 id）仍先回 404，所以錯誤先接住、確認球員存在後再丟
  const [playerRes, statusRes, positions] = await Promise.all([
    repo.findPlayerBasic(playerId),
    repo.findRealLifeStatus(playerId),
    repo.positionMap([playerId]).then((map) => ({ map }), (error) => ({ error })),
  ])
  if (playerRes.error || !playerRes.data) throw new ApiError(404, '找不到這位球員')
  if (positions.error) throw positions.error

  // 今日（台灣日期）一軍賽事：和球員頁、陣容頁同樣的格式；有轉隊的球員用「今天」所屬的球隊對賽程
  const today = getTaiwanDateString()
  const f = await testDataFilters(leagueId)
  const [{ data: games }, history, pctMap] = await Promise.all([
    repo.listMajorGamesOn(today, f),
    getTeamHistory().catch(() => null),
    repo.rosterPercentageMap().catch(() => ({})),
  ])
  const team = history ? teamOn(history, playerRes.data.player_id, today, playerRes.data.team) : playerRes.data.team
  let gameInfo = null
  for (const g of games || []) {
    if (g.home !== team && g.away !== team) continue
    const isHome = g.home === team
    gameInfo = {
      opponent: isHome ? g.away : g.home,
      is_home: isHome,
      time: g.time || null,
      away_team_score: g.away_team_score,
      home_team_score: g.home_team_score,
      is_postponed: g.is_postponed,
    }
    break
  }

  return {
    player: {
      ...playerRes.data,
      team,
      game_info: gameInfo,
      roster_percentage: pctMap?.[playerRes.data.player_id] ?? 0,
      real_life_status: statusRes.data?.status || 'Active',
      position_list: positions.map[playerRes.data.player_id] || null,
    },
  }
}

// 球員詳細視窗要的資料，一次回傳（原本要打 4 支 API，其中名次要抓 8 次完整排行榜）：
//   設定的數據項目、各時間區間的數據、各區間的聯盟名次、近期比賽、持有區間。
// 各部分同時進行，任一部分失敗只是那一塊空著（不讓整個視窗失敗）；回應的 success 跟著「數據」那一塊。
// 呼叫端已確認讀取權限。type：'batter'｜'pitcher'（可省略）。
export async function getPlayerDetail(leagueId, { playerId, type, team }) {
  // 失敗時和原本呼叫 route 一樣，回 { success: false, error }
  const asResult = (e) => ({ success: false, error: e?.message })
  const settled = await Promise.allSettled([
    repo.findLeagueScoringSettings(leagueId),
    loadPlayerStats(playerId, { type, leagueId }).catch(asResult),
    loadRecentGames({ playerId, rawTeam: team || null, type: type === 'pitcher' ? 'pitcher' : 'batter', leagueId }).catch(asResult),
    getPlayerRanks(leagueId, playerId),
    getOwnershipPeriods(leagueId, playerId, type === 'pitcher'),
  ])
  const [settingsRes, statsRes, gamesRes, ranksRes, ownershipRes] = settled
  const settings = settingsRes.status === 'fulfilled' ? settingsRes.value.data : null
  const stats = statsRes.status === 'fulfilled' ? statsRes.value : null
  const games = gamesRes.status === 'fulfilled' ? gamesRes.value : null

  return {
    success: Boolean(stats?.success),
    error: stats?.success ? undefined : (stats?.error || '讀取數據失敗'),
    settings: settings
      ? {
          scoring_type: settings.scoring_type || '',
          batter_stat_categories: settings.batter_stat_categories || [],
          pitcher_stat_categories: settings.pitcher_stat_categories || [],
          roster_positions: settings.roster_positions || null, // 標頭的守位只列出這個聯盟有的位置
        }
      : null,
    batting: stats?.batting || {},
    pitching: stats?.pitching || {},
    isPitcher: Boolean(stats?.isPitcher),
    dnp: stats?.dnp || {},
    minor: stats?.minor || {}, // 二軍期間（球隊已登錄、球員沒有數據）→ 分段數據顯示「二軍」
    ranks: ranksRes.status === 'fulfilled' ? ranksRes.value : {},
    recentGames: games?.success ? (games.games || []) : [],
    ownershipPeriods: ownershipRes.status === 'fulfilled' ? ownershipRes.value : null, // 持有區間分頁；SQL 還沒跑時為 null
  }
}
