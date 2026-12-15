import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season'
import { isSiteAdmin } from '@/lib/server/auth'
import { viewerSeesTestData } from '@/lib/server/testData'
import { getFlag } from '@/lib/server/systemFlags'
import { getStatsSummary } from '@/lib/server/statsSummary'
import { loadPlayersList } from '@/lib/server/loaders/playersList'
import { loadOwnerships } from '@/lib/server/loaders/ownership'
import { loadLeagueOverview } from '@/lib/server/loaders/leagueOverview'
import { loadLeagueSettings } from '@/lib/server/loaders/leagueSettings'
import { loadStartingStatus } from '@/lib/server/loaders/startingStatus'
import { loadRoster } from '@/lib/server/loaders/roster'
import { loadAcquisitionSummary } from '@/lib/server/loaders/acquisitions'
import { listActiveTrades as loadTradeList } from '@/lib/server/domains/trade'
import { loadWatched } from '@/lib/server/loaders/watched'
import { loadRankings } from '@/lib/server/loaders/rankings'
import * as repo from './repo'

// 聯盟讀取聚合：首頁、導覽列、設定頁、球員頁的 bootstrap（一次回傳頁面需要的資料）。
// 資料庫查詢錯誤原樣轉成中文訊息（和原本 route 的回應相同）。

// 把資料庫錯誤轉成 500 的 ApiError（訊息先經 friendlyError，不含原始錯誤）
const dbFail = (err) => new ApiError(500, friendlyError(err))

// 取得登入者的基本資料與聯盟；找不到帳號回 404
async function loadViewer(userId, { columns, leagueOpts, extra }) {
  const [managerRes, siteAdmin, leagues] = await Promise.all([
    repo.findManagerProfile(userId, columns),
    isSiteAdmin(userId),
    repo.leaguesOfManager(userId, leagueOpts),
  ])
  if (managerRes.error || !managerRes.data) throw new ApiError(404, '找不到這位使用者')
  return {
    user: { userId, ...extra(managerRes.data), is_admin: siteAdmin, isAdmin: siteAdmin },
    leagues: leagues || [],
  }
}

export async function getHomeBootstrap(userId) {
  const taiwanToday = getTaiwanDateString()
  const seesTest = await viewerSeesTestData() // 首頁沒有聯盟脈絡：只有網站管理員看得到模擬賽季的假賽程
  const [createLeagueDisabled, announcementsRes, scheduleRes] = await Promise.all([
    getFlag('disableCreateLeague'), // 讀不到用預設值（不停用），不讓首頁載不出來
    repo.latestActiveAnnouncement(),
    repo.majorGamesOn(taiwanToday, { seesTest }),
  ])
  if (announcementsRes.error) throw dbFail(announcementsRes.error)
  if (scheduleRes.error) throw dbFail(scheduleRes.error)

  const payload = {
    apiIntegrationBeta: true,
    isGuest: !userId,
    createLeagueDisabled,
    announcements: announcementsRes.data || [],
    scheduleDate: taiwanToday,
    scheduleGames: scheduleRes.data || [],
    user: null,
    leagues: [],
  }
  if (!userId) return payload

  const viewer = await loadViewer(userId, {
    columns: 'name, email_verified',
    extra: (m) => ({ name: m.name, email_verified: m.email_verified }),
  })
  return { ...payload, ...viewer }
}

export async function getNavbarBootstrap(userId) {
  // 「建立聯盟按鈕要不要灰掉」讀不到時用預設值（不停用），不讓導覽列整個載不出來
  const createLeagueDisabled = await getFlag('disableCreateLeague')
  const payload = { apiIntegrationBeta: true, createLeagueDisabled, isGuest: !userId, user: null, leagues: [] }
  if (!userId) return payload

  const viewer = await loadViewer(userId, {
    columns: 'name, email_verified, must_change_password',
    leagueOpts: { light: true },
    extra: (m) => ({ manager_id: userId, name: m.name, email_verified: m.email_verified, must_change_password: Boolean(m.must_change_password) }),
  })
  // 舊版 user 欄位順序：userId、manager_id、name…（JSON 物件順序不影響前端）
  return { ...payload, ...viewer }
}

function toCategoryWeights(rows = []) {
  const weights = { batter: {}, pitcher: {} }
  rows.forEach((row) => {
    if (!row?.category_type || !row?.category_name) return
    if (!weights[row.category_type]) return
    weights[row.category_type][row.category_name] = parseFloat(row.weight)
  })
  return weights
}

// 聯盟設定頁：只有聯盟管理員／共同管理員。userId 是已登入者。
export async function getSettingsBootstrap(leagueId, userId) {
  const [memberRes, settingsRes, statusRes, finalizedRes] = await Promise.all([
    repo.findMemberRole(leagueId, userId),
    repo.findLeagueSettings(leagueId),
    repo.findLeagueStatus(leagueId),
    repo.findFinalized(leagueId),
  ])
  if (memberRes.error) throw dbFail(memberRes.error)
  if (!memberRes.data) throw new ApiError(403, '你不是這個聯盟的成員')

  const currentUserRole = memberRes.data.role
  if (currentUserRole !== 'Commissioner' && currentUserRole !== 'Co-Commissioner') {
    // 這個回應要多帶 currentUserRole／isAuthorized，前端靠它顯示提示
    return { denied: { currentUserRole, isAuthorized: false, error: '沒有權限：只有管理員或共同管理員可以編輯聯盟設定' } }
  }
  if (settingsRes.error || !settingsRes.data) throw new ApiError(404, friendlyError(settingsRes.error, '讀取聯盟設定失敗'))

  const settings = settingsRes.data
  settings.is_finalized = !finalizedRes.error && finalizedRes.data != null
  // 舊資料的 NA 格鍵叫 'Minor'，統一成 'NA' 再往外傳
  if (settings.roster_positions) settings.roster_positions = normalizeRosterPositions(settings.roster_positions)

  const [scheduleRes, draftPicksRes] = await Promise.all([repo.previewWeeks(), repo.listDraftPicks(leagueId)])
  if (scheduleRes.error) throw dbFail(scheduleRes.error)
  if (draftPicksRes.error) throw dbFail(draftPicksRes.error)

  let categoryWeights = { batter: {}, pitcher: {} }
  if (settings.scoring_type === 'Head-to-Head Fantasy Points') {
    const weightsRes = await repo.listCategoryWeights(leagueId)
    if (weightsRes.error) throw dbFail(weightsRes.error)
    categoryWeights = toCategoryWeights(weightsRes.data || [])
  }

  const draftPicks = draftPicksRes.data || []
  const hasDraftOrder = draftPicks.some((pick) => pick.player_id != null)
  const draftOrder = []
  if (draftPicks.length > 0) {
    const managerIds = [...new Set(draftPicks.map((pick) => pick.manager_id).filter(Boolean))]
    const membersRes = managerIds.length > 0 ? await repo.listMemberNicknames(leagueId, managerIds) : { data: [], error: null }
    if (membersRes.error) throw dbFail(membersRes.error)
    const nicknameMap = {}
    ;(membersRes.data || []).forEach((member) => { nicknameMap[member.manager_id] = member.nickname })
    const seen = new Set()
    draftPicks.forEach((pick) => {
      if (!pick.manager_id || seen.has(pick.manager_id)) return
      seen.add(pick.manager_id)
      draftOrder.push({ manager_id: pick.manager_id, nickname: nicknameMap[pick.manager_id] || '未知玩家' })
    })
  }

  return {
    apiIntegrationBeta: true,
    isAuthorized: true,
    currentUserRole,
    status: statusRes.data?.status || '',
    settings,
    categoryWeights,
    scheduleData: scheduleRes.data || [],
    hasDraftOrder,
    draftOrder,
  }
}

// 球員頁：一次取回球員、持有、聯盟、設定、先發、名單、異動、關注、數據、排名。
export async function getPlayersBootstrap(leagueId, userId) {
  const todayDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  const defaultTimeWindow = DEFAULT_TIME_WINDOW
  // loader 直接呼叫（過渡：包成和 Response 一樣的 ok／status／json()，下面的處理邏輯不用改）
  const viaLoader = (fn) => fn().then(
    (data) => ({ ok: true, status: 200, json: async () => data }),
    (e) => ({ ok: false, status: e?.status || 500, json: async () => ({ success: false, error: e instanceof ApiError ? e.message : '伺服器發生錯誤' }) }),
  )

  // 全部請求同時送出
  const [
    playersRes, ownershipsRes, leagueRes, settingsRes, eliminatedData, todayRes,
    rosterRes, acquisitionsRes, tradesRes, watchedRes, battingStatsRes, rankingsRes,
  ] = await Promise.all([
    viaLoader(async () => ({ success: true, players: await loadPlayersList({ availableOnly: true, hideTest: true }) })), // hideTest：管理員也拿到和一般玩家一樣、不含模擬賽程的版本
    viaLoader(() => loadOwnerships(leagueId)),
    viaLoader(() => loadLeagueOverview(leagueId)),
    viaLoader(() => loadLeagueSettings(leagueId)),
    repo.listEliminated(leagueId),
    viaLoader(async () => ({ success: true, date: todayDate, ...(await loadStartingStatus(todayDate)) })),
    viaLoader(() => loadRoster(leagueId, userId, todayDate)),
    viaLoader(() => loadAcquisitionSummary(leagueId, userId)),
    viaLoader(async () => ({ success: true, ...(await loadTradeList(leagueId, userId)) })),
    viaLoader(() => loadWatched(leagueId, userId)),
    getStatsSummary({ type: 'batting', timeWindow: defaultTimeWindow, leagueId }).then((stats) => ({ ok: true, json: async () => ({ success: true, stats }) }), () => ({ ok: false, json: async () => null })),
    viaLoader(() => loadRankings(leagueId, defaultTimeWindow)),
  ])

  const [
    playersData, ownershipsData, leagueData, settingsData, todayData,
    rosterData, acquisitionsData, tradesData, watchedData, battingStatsData, rankingsData,
  ] = await Promise.all([
    playersRes.json(), ownershipsRes.json(), leagueRes.json(), settingsRes.json(),
    todayRes.json().catch(() => null), rosterRes.json().catch(() => null), acquisitionsRes.json().catch(() => null),
    tradesRes.json().catch(() => null), watchedRes.json().catch(() => null), battingStatsRes.json().catch(() => null),
    rankingsRes.json().catch(() => null),
  ])

  const must = (res, data, message) => {
    if (!res.ok || !data?.success) throw new ApiError(res.status || 500, data?.error || message)
  }
  must(playersRes, playersData, '讀取球員失敗')
  must(ownershipsRes, ownershipsData, '讀取持有資料失敗')
  must(leagueRes, leagueData, '讀取聯盟資料失敗')
  must(settingsRes, settingsData, '讀取聯盟設定失敗')

  const initialRosterLockMap = {}
  if (rosterRes.ok && rosterData?.success && Array.isArray(rosterData.roster)) {
    rosterData.roster.forEach((item) => { initialRosterLockMap[String(item.player_id)] = item })
  }

  const activeTradePlayerIds = new Set()
  if (tradesRes.ok && tradesData?.success && Array.isArray(tradesData.trades)) {
    tradesData.trades.forEach((trade) => {
      const status = String(trade.status || '').toLowerCase()
      if (status === 'pending' || status === 'accepted') {
        ;(trade.initiator_player_ids || []).forEach((id) => activeTradePlayerIds.add(id))
        ;(trade.recipient_player_ids || []).forEach((id) => activeTradePlayerIds.add(id))
      }
    })
  }

  const playerStats = {}
  if (battingStatsRes.ok && battingStatsData?.success && Array.isArray(battingStatsData.stats)) {
    battingStatsData.stats.forEach((stat) => { playerStats[stat.player_id] = stat })
  }

  const playerRankings = {}
  if (rankingsRes.ok && rankingsData?.success && Array.isArray(rankingsData.rankings)) {
    rankingsData.rankings.forEach((row) => { playerRankings[row.player_id] = row.rank })
  }

  return {
    apiIntegrationBeta: true,
    players: playersData.players || [],
    ownerships: ownershipsData.ownerships || [],
    league: leagueData,
    settings: settingsData,
    startingStatus: todayData?.success
      ? {
        lineup_by_player_id: todayData.lineup_by_player_id || {},
        lineup_teams: todayData.lineup_teams || [],
        pitcher_player_ids: todayData.pitcher_player_ids || [],
      }
      : null,
    acquisitionData: acquisitionsData?.success ? acquisitionsData : null,
    activeTradePlayerIds: Array.from(activeTradePlayerIds),
    watchedIds: watchedData?.success ? (watchedData.watchedIds || []) : [],
    myRosterLockMap: initialRosterLockMap,
    playerStats,
    playerRankings,
    timeWindow: defaultTimeWindow,
    eliminated: eliminatedData?.data || [],
  }
}
