import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { getTaiwanDateString, taiwanToday } from '@/lib/shared/taiwanDate'
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'
import { hasDraftOrderFromPicks } from '@/lib/shared/leagueSettingsLock'
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season'
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule'
import { isSiteAdmin } from '@/lib/server/auth'
import { viewerSeesTestData, testDataFilters } from '@/lib/server/testData'
import { getFlag } from '@/lib/server/systemFlags'
import { loadLeagueOverview } from '@/lib/server/loaders/leagueOverview'
import { loadLeagueSettings } from '@/lib/server/loaders/leagueSettings' // 聯盟設定還不是一個領域（route-map 的 leagueSettings 分組），先直接用 loader
import { getPlayersList, getStartingStatus, getStatsSummary } from '@/lib/server/domains/player'
import { getOwnerships, getRoster, getAcquisitionSummary, getWatched } from '@/lib/server/domains/roster'
import { getPlayerRankings } from '@/lib/server/domains/standings'
import { hasOfflineDraft, MANUAL_ENTRY } from '@/lib/server/domains/offlineDraft'
import { listActiveTrades } from '@/lib/server/domains/trade'
import * as repo from './repo'

// 聯盟讀取聚合：首頁、導覽列、設定頁、球員頁、聯盟首頁的 bootstrap（一次回傳頁面需要的資料），
// 聯盟總覽、公開聯盟列表、刪除聯盟。陣容頁的 bootstrap 在 rosterBootstrap.js。
// 其他領域的資料一律透過對方的 index.js（不直接 import 別人的 loader／repo）。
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

  const [viewer, onboardingRes] = await Promise.all([
    loadViewer(userId, {
      columns: 'name, email_verified',
      extra: (m) => ({ name: m.name, email_verified: m.email_verified }),
    }),
    repo.findOnboardingSeenAt(userId),
  ])
  // 新手引導的「看過了沒」：true／false；查不到（欄位還沒建、查詢失敗）給 null，前端當作不顯示，不讓首頁因此載不出來
  const onboardingSeen = onboardingRes.error || !onboardingRes.data ? null : Boolean(onboardingRes.data.onboarding_seen_at)
  return { ...payload, ...viewer, user: { ...viewer.user, onboarding_seen: onboardingSeen } }
}

// 記錄「這個帳號看過新手引導了」。冪等：已經看過就什麼都不改；回傳 { ok: true }。
export async function markOnboardingSeen(userId) {
  const { error } = await repo.markOnboardingSeenAt(userId, new Date().toISOString())
  if (error) throw dbFail(error)
  return { ok: true }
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
  const hasDraftOrder = hasDraftOrderFromPicks(draftPicks) // 與儲存設定時伺服器的檢查共用同一個定義
  // 手動登錄已開始（登錄草稿存在，#503／#511）：編輯頁另外鎖幾個欄位，與儲存時伺服器的檢查相同
  const offlineDraftExists = settings.draft_type === MANUAL_ENTRY && hasDraftOrder ? await hasOfflineDraft(leagueId) : false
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
    hasOfflineDraft: offlineDraftExists,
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
    viaLoader(async () => ({ success: true, players: await getPlayersList({ availableOnly: true, hideTest: true }) })), // hideTest：管理員也拿到和一般玩家一樣、不含模擬賽程的版本
    viaLoader(() => getOwnerships(leagueId)),
    viaLoader(() => loadLeagueOverview(leagueId)),
    viaLoader(() => loadLeagueSettings(leagueId)),
    repo.listEliminated(leagueId),
    viaLoader(async () => ({ success: true, date: todayDate, ...(await getStartingStatus(todayDate)) })),
    viaLoader(() => getRoster(leagueId, userId, todayDate)),
    viaLoader(() => getAcquisitionSummary(leagueId, userId)),
    viaLoader(async () => ({ success: true, ...(await listActiveTrades(leagueId, userId)) })),
    viaLoader(() => getWatched(leagueId, userId)),
    getStatsSummary({ type: 'batting', timeWindow: defaultTimeWindow, leagueId }).then((stats) => ({ ok: true, json: async () => ({ success: true, stats }) }), () => ({ ok: false, json: async () => null })),
    viaLoader(() => getPlayerRankings(leagueId, defaultTimeWindow)),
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

// ───────────── 聯盟總覽（/api/league/[id]）─────────────
// 呼叫端（route）已確認讀取權限（成員、管理員、公開聯盟或被邀請的人）。回傳整包（含 success: true）。
export function getLeagueOverview(leagueId) {
  return loadLeagueOverview(leagueId)
}

// 只回聯盟目前狀態（總攬頁在選秀前輪詢用，#502）：一次只查 league_statuses 一列，不讀成員、設定、賽程。
export async function getLeagueStatusOnly(leagueId) {
  const { data, error } = await repo.findLeagueStatus(leagueId)
  if (error) throw dbFail(error)
  return { success: true, status: data?.status || 'unknown' }
}

// ───────────── 刪除聯盟（只有主委）─────────────
// 呼叫端已確認是主委。已鎖定隊伍的聯盟不能刪。
export async function deleteLeague(leagueId) {
  const { data: finalizedStatus, error: finalizedError } = await repo.findFinalizedSingle(leagueId)
  if (!finalizedError && finalizedStatus) throw new ApiError(403, '聯盟已鎖定隊伍名單，無法刪除，請先解除鎖定')

  // 先拿掉 test_league 的關聯，避免外鍵衝突
  const { error: testLeagueDeleteError } = await repo.deleteTestLeagueLink(leagueId)
  if (testLeagueDeleteError) {
    console.error('Error deleting test_league row:', testLeagueDeleteError)
    throw new ApiError(500, '刪除測試聯盟關聯失敗')
  }

  // 刪 league_settings 會連帶刪除聯盟的所有資料
  const { error: deleteError } = await repo.deleteLeagueSettings(leagueId)
  if (deleteError) {
    console.error('Error deleting league:', deleteError)
    throw new ApiError(500, '刪除聯盟失敗')
  }
  return { message: '聯盟已刪除' }
}

// ───────────── 公開聯盟列表 ─────────────
// 可以公開加入的聯盟：還沒選秀、設為公開、不是測試聯盟、還沒鎖定、沒額滿（邀請中的人先占席位）、選秀時間還沒過。依選秀時間排序。
export async function listPublicLeagues() {
  // 先縮小集合——可加入的聯盟一定是「還沒選秀」的，後面的查詢都只帶這一小串 id（#238）
  const { data: preDraftRows, error: statusError } = await repo.listPreDraftStatuses()
  if (statusError) {
    console.error('Error fetching statuses:', statusError)
    throw new ApiError(500, '讀取狀態失敗')
  }
  const preDraftIds = (preDraftRows || []).map((s) => s.league_id)
  if (preDraftIds.length === 0) return { leagues: [] }

  const { data: publicLeagues, error: leaguesError } = await repo.listPublicLeagueSettings(preDraftIds)
  if (leaguesError) {
    console.error('Error fetching public leagues:', leaguesError)
    throw new ApiError(500, '讀取聯盟列表失敗')
  }

  // 測試聯盟不出現在公開聯盟列表
  const testIds = await repo.testLeagueIds()
  const visibleLeagues = (publicLeagues || []).filter((l) => !testIds.has(l.league_id))
  if (visibleLeagues.length === 0) return { leagues: [] }

  const leagueIds = visibleLeagues.map((l) => l.league_id)
  const [finalizedRes, membersRes, invitesRes] = await Promise.all([
    repo.listFinalizedIn(leagueIds),
    repo.listMembersIn(leagueIds), // 算人數與「邀請中的人是不是已經在聯盟裡」都用它
    repo.listPendingInvitesIn(leagueIds),
  ])

  const preDraftLeagueIds = new Set(preDraftIds)
  if (finalizedRes.error) console.error('Error fetching finalized:', finalizedRes.error) // 讀不到就不排除任何聯盟
  const finalizedLeagueIds = new Set((finalizedRes.data || []).map((f) => f.league_id))

  if (membersRes.error) {
    console.error('Error fetching members:', membersRes.error)
    throw new ApiError(500, '讀取成員失敗')
  }
  const allMembers = membersRes.data || []
  const memberCountMap = {}
  allMembers.forEach((m) => { memberCountMap[m.league_id] = (memberCountMap[m.league_id] || 0) + 1 })

  // 邀請中的人先占席位（有人被邀請但還沒回覆時，這些席位不開放給公開加入）；邀請表讀不到就不占
  const reservedMap = {}
  if (!invitesRes.error) {
    const inLeague = new Set(allMembers.map((m) => `${m.league_id}:${m.manager_id}`))
    ;(invitesRes.data || []).forEach((r) => {
      if (!inLeague.has(`${r.league_id}:${r.manager_id}`)) reservedMap[r.league_id] = (reservedMap[r.league_id] || 0) + 1
    })
  }

  const now = new Date()
  const eligibleLeagues = visibleLeagues.filter((league) => {
    if (!preDraftLeagueIds.has(league.league_id)) return false
    if (finalizedLeagueIds.has(league.league_id)) return false
    const currentMembers = memberCountMap[league.league_id] || 0
    if (currentMembers + (reservedMap[league.league_id] || 0) >= league.max_teams) return false
    if (league.live_draft_time && new Date(league.live_draft_time) < now) return false
    return true
  }).map((league) => ({ ...league, current_members: memberCountMap[league.league_id] || 0 }))

  // 選秀時間近的在前，沒設選秀時間的排最後
  eligibleLeagues.sort((a, b) => {
    if (!a.live_draft_time && !b.live_draft_time) return 0
    if (!a.live_draft_time) return 1
    if (!b.live_draft_time) return -1
    return new Date(a.live_draft_time) - new Date(b.live_draft_time)
  })
  return { leagues: eligibleLeagues }
}

// 聯盟設定、賽程等總覽資料；找不到聯盟回 404（其他錯誤原樣丟出，由 withApi 轉成中文 500）
export async function overviewDataOr404(leagueId) {
  try {
    return await repo.leagueOverviewData(leagueId)
  } catch (error) {
    if (error?.statusCode === 404) throw new ApiError(404, '找不到這個聯盟')
    throw error
  }
}

// 今日先發：打序（player_id → 棒次）、有公布名單的球隊、先發投手
function toStartingStatus(lineupRows, pitcherRows) {
  const lineupByPlayerId = {}
  const lineupTeams = new Set()
  ;(lineupRows || []).forEach((row) => {
    if (row.team) lineupTeams.add(row.team)
    if (row.player_id && row.batting_no != null) lineupByPlayerId[String(row.player_id)] = Number(row.batting_no)
  })
  return {
    lineup_by_player_id: lineupByPlayerId,
    lineup_teams: Array.from(lineupTeams),
    pitcher_player_ids: (pitcherRows || []).map((row) => String(row.player_id)).filter(Boolean),
  }
}

// ───────────── 聯盟首頁（overview-bootstrap）─────────────
// 呼叫端已確認是成員（或網站管理員）。資料庫錯誤轉成中文 500（和原本 route 的回應相同）。
export async function getOverviewBootstrap(leagueId, userId) {
  const payload = await overviewDataOr404(leagueId)
  const currentWeek = getCurrentWeekFromSchedule(payload.schedule)
  const todayDate = getTaiwanDateString()
  const tdf = await testDataFilters(leagueId)

  const [managerRes, siteAdmin, matchupsRes, standingsRes, liveStandingsRes, waiverPriorityRes, transRes, waiverRes, watchedRes, todayGamesRes, startingLineupRes, startingPitcherRes, ownershipRes, rosterPercentageMap, eliminatedRes, settingsRes] = await Promise.all([
    repo.findManagerNameMaybe(userId),
    isSiteAdmin(userId),
    repo.listWeekMatchups(leagueId, currentWeek),
    repo.listStandings(leagueId),
    repo.listLiveStandings(leagueId),
    repo.listWaiverPriority(leagueId),
    repo.listTransactions(leagueId),
    repo.listProcessedWaivers(leagueId, taiwanToday()),
    repo.listWatchedIds(leagueId, userId),
    repo.listMajorGamesOn(todayDate, tdf),
    repo.listStartingLineup(todayDate),
    repo.listStartingPitchers(todayDate),
    repo.listLeagueOwnerships(leagueId),
    repo.rosterPercentageMap().catch(() => ({})),
    repo.listEliminated(leagueId),
    repo.findLockEliminated(leagueId),
  ])

  for (const res of [managerRes, matchupsRes, standingsRes]) if (res.error) throw dbFail(res.error)
  if (liveStandingsRes.error) console.warn('Warning: Failed to fetch live standings:', liveStandingsRes.error.message) // 即時戰績可有可無
  for (const res of [transRes, waiverRes, watchedRes, todayGamesRes, startingLineupRes, startingPitcherRes, ownershipRes]) if (res.error) throw dbFail(res.error)

  const ownershipRows = (ownershipRes.data || []).filter((row) => {
    const status = String(row.status || '').trim().toLowerCase()
    return status === 'on team' || status === 'waiver'
  })

  // 已確定晉級季後賽（只看結算戰績；即時戰績不標示）
  const clinchedIds = await repo.clinchedManagerIds(leagueId, { standings: standingsRes.data, league: payload.league, status: payload.status })
  const [standingsRows, liveStandingsRows] = await Promise.all([
    repo.withTieNotes(leagueId, standingsRes.data || [], 'official'),
    repo.withTieNotes(leagueId, liveStandingsRes.data || [], 'live'),
  ])
  const standingsWithWaiver = standingsRows.map((team) => {
    const waiver = waiverPriorityRes.data?.find((w) => w.manager_id === team.manager_id)
    return { ...team, waiver_rank: waiver ? waiver.rank : '-', clinched_playoffs: clinchedIds.has(team.manager_id) }
  })
  const liveStandingsWithWaiver = liveStandingsRows.map((team) => {
    const waiver = waiverPriorityRes.data?.find((w) => w.manager_id === team.manager_id)
    return { ...team, waiver_rank: waiver ? waiver.rank : '-' }
  })

  const playerIds = new Set()
  ;(transRes.data || []).forEach((t) => { if (t.player_id) playerIds.add(t.player_id) })
  ;(waiverRes.data || []).forEach((w) => {
    if (w.player_id) playerIds.add(w.player_id)
    if (w.drop_player_id) playerIds.add(w.drop_player_id)
  })

  const memberMap = {}
  ;(payload.members || []).forEach((m) => { memberMap[m.manager_id] = m.nickname })

  const playerMap = {}
  if (playerIds.size > 0) {
    const ids = Array.from(playerIds)
    const [playersRes, posMap] = await Promise.all([repo.listPlayerBasics(ids), repo.positionMap(ids)])
    if (!playersRes.error && playersRes.data) {
      playersRes.data.forEach((p) => {
        playerMap[p.player_id] = { ...p, position_list: posMap[p.player_id], roster_percentage: rosterPercentageMap[p.player_id] ?? 0 }
      })
    }
  }

  const transactions = (transRes.data || []).map((t) => ({
    ...t,
    player: playerMap[t.player_id] || { name: 'Unknown' },
    manager: { nickname: memberMap[t.manager_id] || 'Unknown' },
  }))
  const waivers = (waiverRes.data || []).map((w) => ({
    ...w,
    player: playerMap[w.player_id] || { name: 'Unknown' },
    drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
    manager: { nickname: memberMap[w.manager_id] || 'Unknown' },
  }))

  return {
    ...payload,
    apiIntegrationBeta: true,
    user: {
      manager_id: userId,
      name: managerRes.data?.name || '',
      email_verified: Boolean(managerRes.data?.email_verified),
      is_admin: siteAdmin,
      isAdmin: siteAdmin,
    },
    todayDate,
    todayScheduleGames: todayGamesRes.data || [],
    currentWeek,
    matchups: matchupsRes.data || [],
    standings: standingsWithWaiver,
    transactions,
    waivers,
    watchedIds: (watchedRes.data || []).map((w) => w.player_id),
    ownerships: ownershipRows,
    startingStatus: toStartingStatus(startingLineupRes.data, startingPitcherRes.data),
    liveStandings: liveStandingsWithWaiver,
    rosterPercentageMap,
    eliminated: eliminatedRes.data || [],
    lockEliminatedTeams: settingsRes.data?.lock_eliminated_teams || 'No',
  }
}
