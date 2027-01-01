import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { shiftToTaiwan, taiwanToday } from '@/lib/shared/taiwanDate'
import { isUuid } from '@/lib/shared/queryInput'
import { isPastManualDraftHardStop, manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams'
import { clearTestLeagueCache } from '@/lib/server/testData'
import { adjustQuota, getQuotaBalance, getQuotaHistory, isQuotaUuid, listQuotaManagers, parseAdjustment, MAX_QUOTA_ADJUST, QUOTA_REASON_LABEL } from '@/lib/server/domains/membership'
import { getFinalStandings as readFinalStandings, replaceFinalStandings } from '@/lib/server/domains/standings'
import { transferLeagueManager, findTransferTarget, listTransferRequests, createTransferRequest, cancelTransferRequest, cancelTeamTransferRequests, getTransferAvailability } from '@/lib/server/domains/membership'
import { isSiteAdminFresh, LEAGUE_ADMIN_ROLES } from '@/lib/server/auth'
import * as repo from './repo'

// 後台「聯盟與經理管理」的業務規則。身分與角色由 route 的 withApi（access）確認後傳進來；
// 錯誤一律丟 ApiError（訊息與狀態碼和遷移前的 route 相同），或資料庫原始錯誤（由 withApi 轉成中文）。

/**
 * 遷移前這幾支 route 的 catch 一律回固定的中文訊息（不依錯誤碼換說明）。
 * 為了行為不變：預期中的 ApiError 原樣丟出，其他錯誤記 log 後換成固定訊息的 500。
 */
async function withFixedError(label, message, fn) {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof ApiError) throw error
    console.error(label, error)
    throw new ApiError(500, message)
  }
}

// ───────────── 聯盟列表與狀態 ─────────────
export const LEAGUE_STATUSES = [
  'pre-draft',
  'post-draft & pre-season',
  'drafting now',
  'in season',
  'playoffs',
  'finished',
]

/** 目前是第幾週：開季前 0、季後是最後一週、找不到對應的週為 null。schedule 依 week_number 由小到大 */
export function currentWeekOf(schedule, now = new Date()) {
  if (!schedule.length) return null
  const taiwanTime = shiftToTaiwan(now)
  const firstWeekStart = shiftToTaiwan(schedule[0].week_start)
  const lastWeekEnd = shiftToTaiwan(schedule[schedule.length - 1].week_end)
  if (taiwanTime < firstWeekStart) return 0 // before season
  if (taiwanTime > lastWeekEnd) return schedule[schedule.length - 1].week_number
  const current = schedule.find((w) => {
    const start = shiftToTaiwan(w.week_start)
    const end = shiftToTaiwan(w.week_end)
    end.setUTCHours(23, 59, 59, 999)
    return taiwanTime >= start && taiwanTime <= end
  })
  return current ? current.week_number : null
}

/** 後台聯盟監控：所有聯盟與人數、管理員、狀態、目前週次 */
export function listLeagues() {
  return withFixedError('Admin leagues error:', '伺服器發生錯誤', async () => {
    const { data: leagues, error: leaguesError } = await repo.listLeagueSettings()
    if (leaguesError) throw new ApiError(500, '讀取聯盟列表失敗')
    if (!leagues || leagues.length === 0) return { leagues: [] }

    const leagueIds = leagues.map((l) => l.league_id)
    // 下面這些查詢出錯時當作沒有資料（和遷移前相同）
    const { data: statuses } = await repo.listStatuses(leagueIds)
    const statusMap = {}
    ;(statuses || []).forEach((s) => { statusMap[s.league_id] = s.status })

    const { data: allMembers } = await repo.listMembersOf(leagueIds)

    // 邀請中的人先占席位：待處理邀請（對象還不是成員）要算進「已滿」的判斷
    const { data: pendingInvites } = await repo.listPendingInvitesOf(leagueIds)
    const memberSet = new Set((allMembers || []).map((m) => `${m.league_id}:${m.manager_id}`))
    const pendingMap = {}
    const seenInvite = new Set()
    ;(pendingInvites || []).forEach((i) => {
      const key = `${i.league_id}:${i.manager_id}`
      if (memberSet.has(key) || seenInvite.has(key)) return
      seenInvite.add(key)
      pendingMap[i.league_id] = (pendingMap[i.league_id] || 0) + 1
    })

    const memberCountMap = {}
    const commissionerMap = {}
    ;(allMembers || []).forEach((m) => {
      memberCountMap[m.league_id] = (memberCountMap[m.league_id] || 0) + 1
      if (m.role === 'Commissioner') commissionerMap[m.league_id] = m.nickname
    })

    const { data: finalizedList } = await repo.listFinalizedOf(leagueIds)
    const finalizedSet = new Set((finalizedList || []).map((f) => f.league_id))

    const { data: allSchedules } = await repo.listSchedulesOf(leagueIds)
    const scheduleMap = {}
    ;(allSchedules || []).forEach((s) => {
      if (!scheduleMap[s.league_id]) scheduleMap[s.league_id] = []
      scheduleMap[s.league_id].push(s)
    })

    const { data: testRows } = await repo.listTestLeagueIds()
    const testIds = new Set((testRows || []).map((r) => r.league_id))

    const manualIds = leagues.filter((l) => l.draft_type === 'Manual Entry').map((l) => l.league_id)
    const { data: offlineRows } = manualIds.length ? await repo.listOfflineDraftsOf(manualIds) : { data: [] }
    const offlineState = {}
    ;(offlineRows || []).forEach((r) => { offlineState[r.league_id] = r.state })

    const now = new Date()
    return {
      leagues: leagues.map((league) => ({
        league_id: league.league_id,
        league_name: league.league_name,
        status: statusMap[league.league_id] || 'unknown',
        draft_type: league.draft_type,
        scoring_type: league.scoring_type,
        max_teams: league.max_teams,
        current_members: memberCountMap[league.league_id] || 0,
        pending_invites: pendingMap[league.league_id] || 0,
        is_test: testIds.has(league.league_id),
        commissioner: commissionerMap[league.league_id] || '-',
        live_draft_time: league.live_draft_time,
        start_scoring_on: league.start_scoring_on,
        playoffs: league.playoffs,
        is_finalized: finalizedSet.has(league.league_id),
        created_at: league.created_at,
        renewed_from: league.renewed_from || null,
        current_week: currentWeekOf(scheduleMap[league.league_id] || [], now),
        manual_draft: manualDraftMonitor(league, statusMap[league.league_id], offlineState[league.league_id], now),
      })),
    }
  })
}

/**
 * 手動登錄聯盟的登錄狀況（#503 設計 2.9 的後台監控）；不是手動登錄、或已經不在選秀前就回 null。
 *   state：none（還沒開始）／draft（登錄中）／submitted
 *   overdue：已過登錄期限（台灣日期，期限當天 23:59 之後）且還沒送出
 *   pastHardStop：已到開始計分日前 1 天、還沒送出 → 不能再送出，要網站管理員處理
 */
export function manualDraftMonitor(league, status, offlineStateValue, now = new Date()) {
  if (league?.draft_type !== 'Manual Entry' || status !== 'pre-draft') return null
  const state = offlineStateValue || 'none'
  const pending = state !== 'submitted'
  const deadline = league.manual_draft_deadline || null
  return {
    state,
    deadline: deadline ? manualDeadlineFromIso(deadline) : null,
    overdue: pending && Boolean(deadline) && new Date(deadline).getTime() < now.getTime(),
    pastHardStop: pending && isPastManualDraftHardStop(league.start_scoring_on, now.getTime()),
  }
}

/** 後台手動改聯盟狀態。body: { leagueId, status } */
export function setLeagueStatus(body) {
  return withFixedError('Admin league status patch error:', '伺服器發生錯誤', async () => {
    const leagueId = String(body?.leagueId || '').trim()
    const status = String(body?.status || '').trim()
    if (!leagueId || !status) throw new ApiError(400, '缺少 leagueId 或狀態')
    if (!LEAGUE_STATUSES.includes(status)) throw new ApiError(400, '無效的狀態值')

    const { data: existingLeague, error: leagueErr } = await repo.getLeague(leagueId)
    if (leagueErr || !existingLeague) throw new ApiError(404, '找不到這個聯盟')

    const { error: upsertErr } = await repo.upsertLeagueStatus(leagueId, status)
    if (upsertErr) throw new ApiError(500, '更新狀態失敗')
    return { league_id: leagueId, status }
  })
}

/**
 * 把聯盟標成／取消「測試聯盟」。body: { is_test: boolean }
 * 測試聯盟：不計入球員持有率、不出現在公開聯盟列表、不能公開加入；模擬賽季的假資料只有測試聯盟與網站管理員看得到。
 */
export async function setTestFlag(leagueId, body) {
  if (!/^[0-9a-f-]{36}$/i.test(leagueId || '')) throw new ApiError(400, '聯盟編號格式不正確')
  if (typeof body.is_test !== 'boolean') throw new ApiError(400, '缺少 is_test')

  const { data: lg } = await repo.findLeague(leagueId)
  if (!lg) throw new ApiError(404, '找不到這個聯盟')

  const { error } = body.is_test ? await repo.markTestLeague(leagueId) : await repo.unmarkTestLeague(leagueId)
  if (error) throw new ApiError(500, '更新失敗，請稍後再試')
  clearTestLeagueCache()
  return { is_test: body.is_test }
}

// ───────────── 最終排名 ─────────────
export function getFinalStandings(leagueId) {
  return withFixedError('Unexpected error:', '發生未預期的錯誤', async () => {
    const { finalStandings } = await readFinalStandings(leagueId)
    return { standings: finalStandings || [] }
  })
}

/** body: { standings: [{ manager_id, rank }] }，整份取代 */
export function setFinalStandings(leagueId, body) {
  return withFixedError('Unexpected error:', '發生未預期的錯誤', async () => {
    const { standings } = body
    if (!Array.isArray(standings) || standings.length === 0) throw new ApiError(400, '請提供排名陣列')
    for (const standing of standings) {
      if (!standing.manager_id || typeof standing.rank !== 'number') throw new ApiError(400, '每筆排名都必須有 manager_id 與名次')
    }
    const { finalStandings } = await replaceFinalStandings(leagueId, standings.map((s) => ({ manager_id: s.manager_id, rank: s.rank })))
    return { finalStandings, message: '最終排名已更新' }
  })
}

// ───────────── 成員、名單、異動 ─────────────
/** 後台「最終排名」頁用：某個聯盟的成員名單 */
export async function listMembers(leagueId) {
  const { data, error } = await repo.listMembersWithNames(leagueId)
  if (error) throw error
  return { members: data || [] }
}

const POSITION_ORDER = {
  'C': 1, '1B': 2, '2B': 3, '3B': 4, 'SS': 5, 'CI': 6, 'MI': 7,
  'LF': 8, 'CF': 9, 'RF': 10, 'OF': 11, 'Util': 12,
  'SP': 13, 'RP': 14, 'P': 15, 'BN': 16, 'NA': 17, // Minor
}

function gameMapOf(scheduleData) {
  const gameMap = {}
  ;(scheduleData || []).forEach((game) => {
    // Validate time field - must be a valid timestamp string
    const validTime = game.time && typeof game.time === 'string' ? game.time : null
    const common = { time: validTime, place: game.place || 'Stadium', away_team_score: game.away_team_score, home_team_score: game.home_team_score, is_postponed: game.is_postponed }
    gameMap[game.home] = { opponent: game.away, is_home: true, ...common }
    gameMap[game.away] = { opponent: game.home, is_home: false, ...common }
  })
  return gameMap
}

/**
 * 後台名單監控：某一天（預設台灣今天）的名單。
 * 有 managerId → { roster, date }（和一般名單頁相同的平面陣列）；沒有 → 依暱稱分組 { rosters, members, date }
 */
export async function getRosters(leagueId, { managerId, gameDate } = {}) {
  const { data: membersData, error: membersError } = await repo.listMemberNicknames(leagueId)
  if (membersError) throw membersError
  const memberMap = {}
  membersData.forEach((m) => { memberMap[m.manager_id] = m.nickname })

  const searchDateStr = gameDate || taiwanToday()

  const { data: rosterData, error: rosterError } = await repo.listRosterPositions(leagueId, searchDateStr, managerId)
  if (rosterError) throw rosterError

  const [positionMap, { data: realLifeStatus }, { data: scheduleData }] = await Promise.all([
    repo.positionMapOf((rosterData || []).map((r) => r.player_id)), // 只查這份陣容裡的球員
    repo.listRealLifeStatus(),
    repo.listMajorGamesOn(searchDateStr),
  ])

  const statusMap = {}
  if (realLifeStatus) realLifeStatus.forEach((s) => { statusMap[s.player_id] = s.status })
  const gameMap = gameMapOf(scheduleData)

  // 球員「這一天」所屬的球隊（轉隊生效日前後各用各的球隊對賽程）
  const teamHistory = await getTeamHistory()

  const formattedRoster = (rosterData || []).map((item) => {
    const defaultPos = item.player?.batter_or_pitcher === 'pitcher' ? 'P' : 'Util'
    const posList = positionMap[item.player_id] || defaultPos
    const team = teamOn(teamHistory, item.player_id, searchDateStr, item.player?.team)
    const gameInfo = team ? gameMap[team] : null
    return {
      ...item,
      name: item.player?.name,
      team,
      position_list: posList,
      batter_or_pitcher: item.player?.batter_or_pitcher,
      identity: item.player?.identity,
      real_life_status: statusMap[item.player_id] || 'UNREGISTERED',
      game_info: gameInfo,
    }
  }).sort((a, b) => (POSITION_ORDER[a.position] || 99) - (POSITION_ORDER[b.position] || 99))

  if (managerId) return { roster: formattedRoster, date: searchDateStr }

  const rosterByManager = {}
  formattedRoster.forEach((player) => {
    const managerNick = memberMap[player.manager_id] || player.manager_id
    if (!rosterByManager[managerNick]) rosterByManager[managerNick] = []
    rosterByManager[managerNick].push(player)
  })
  return { rosters: rosterByManager, members: membersData, date: searchDateStr }
}

/** 後台異動監控：交易紀錄、waiver 申請、waiver 順位 */
export function getTransactions(leagueId) {
  return withFixedError('Admin transactions error:', '伺服器發生錯誤', async () => {
    const [transRes, waiverRes, membersRes, priorityRes, rosterPercentageMap] = await Promise.all([
      repo.listTransactions(leagueId),
      repo.listWaiverClaims(leagueId),
      repo.listMemberNicknames(leagueId),
      repo.listWaiverPriority(leagueId),
      repo.rosterPercentageMap().catch(() => ({})),
    ])
    if (transRes.error) throw transRes.error
    if (waiverRes.error) throw waiverRes.error
    if (membersRes.error) throw membersRes.error

    const playerIds = new Set()
    transRes.data.forEach((t) => { if (t.player_id) playerIds.add(t.player_id) })
    waiverRes.data.forEach((w) => {
      if (w.player_id) playerIds.add(w.player_id)
      if (w.drop_player_id) playerIds.add(w.drop_player_id)
    })

    const playerMap = {}
    if (playerIds.size > 0) {
      const { data: players, error: pError } = await repo.listPlayers(Array.from(playerIds))
      const posMap = await repo.positionMapOf(playerIds) // 守位（分批、平行查詢，出錯會丟出）
      if (!pError && players) {
        players.forEach((p) => {
          playerMap[p.player_id] = { ...p, position_list: posMap[p.player_id], roster_percentage: rosterPercentageMap[p.player_id] ?? 0 }
        })
      }
    }

    const memberMap = {}
    membersRes.data.forEach((m) => { memberMap[m.manager_id] = m.nickname })

    const priorityMap = {}
    if (priorityRes && priorityRes.data) priorityRes.data.forEach((p) => { priorityMap[p.manager_id] = p.rank })

    const priorityRankings = []
    if (priorityRes && priorityRes.data) {
      priorityRes.data.forEach((p) => priorityRankings.push({ rank: p.rank, nickname: memberMap[p.manager_id] || 'Unknown' }))
      priorityRankings.sort((a, b) => a.rank - b.rank)
    }

    return {
      transactions: transRes.data.map((t) => ({
        ...t,
        player: playerMap[t.player_id] || { name: 'Unknown' },
        manager: { nickname: memberMap[t.manager_id] || 'Unknown' },
      })),
      waivers: waiverRes.data.map((w) => ({
        ...w,
        player: playerMap[w.player_id] || { name: 'Unknown' },
        drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
        manager: { nickname: memberMap[w.manager_id] || 'Unknown' },
        waiver_priority: priorityMap[w.manager_id] || '-',
      })),
      priorityRankings,
      totalManagers: Object.keys(memberMap).length,
    }
  })
}

// ───────────── 玩家帳號 ─────────────
export function maskEmail(email) {
  if (!email || !email.includes('@')) return email || '-'
  const [name, domain] = email.split('@')
  if (name.length <= 2) return `${name[0] || '*'}***@${domain}`
  return `${name.slice(0, 2)}***@${domain}`
}

/** 後台玩家監控：全部玩家的驗證信狀態與摘要 */
export function listManagers(now = new Date()) {
  return withFixedError('Admin managers error:', '伺服器發生錯誤', async () => {
    const { data: managers, error } = await repo.listAllManagers()
    if (error) throw new ApiError(500, '讀取玩家列表失敗')

    const rows = (managers || []).map((m) => {
      const hasToken = !!m.verification_token
      const tokenExpiresAt = m.verification_token_expires ? new Date(m.verification_token_expires) : null
      const tokenExpired = hasToken && tokenExpiresAt ? tokenExpiresAt < now : false
      const tokenActive = hasToken && tokenExpiresAt ? tokenExpiresAt >= now : hasToken
      return {
        manager_id: m.manager_id,
        name: m.name || '-',
        email_address: m.email_address || '-',
        email_masked: maskEmail(m.email_address),
        must_change_password: !!m.must_change_password,
        email_verified: !!m.email_verified,
        has_verification_token: hasToken,
        verification_token_expires: m.verification_token_expires,
        verification_token_expired: tokenExpired,
        verification_token_active: tokenActive,
        created_at: m.created_at,
        verification_email_sent_count: m.verification_email_sent_count || 0,
        last_verification_email_sent_at: m.last_verification_email_sent_at,
      }
    })

    const summary = {
      total: rows.length,
      verified: rows.filter((r) => r.email_verified).length,
      unverified: rows.filter((r) => !r.email_verified).length,
      mustChangePassword: rows.filter((r) => r.must_change_password).length,
      hasToken: rows.filter((r) => r.has_verification_token).length,
      tokenActive: rows.filter((r) => r.verification_token_active).length,
      tokenExpired: rows.filter((r) => r.verification_token_expired).length,
      resendHeavy: rows.filter((r) => (r.verification_email_sent_count || 0) >= 3).length,
    }
    return { summary, managers: rows }
  })
}

// ───────────── 建立聯盟額度 ─────────────
/** 玩家清單與餘額。沒有關鍵字時只列出有額度紀錄的玩家（全站有上千位，不整張列出） */
export async function listQuota({ q = '', limit: rawLimit } = {}) {
  const limit = Math.min(Math.max(parseInt(rawLimit || '50', 10) || 50, 1), 100)
  const { managers, error } = await listQuotaManagers({ q, limit })
  if (error) throw new ApiError(500, `讀取失敗：${friendlyError(error, undefined, true)}`)
  return { managers, max_adjust: MAX_QUOTA_ADJUST }
}

/** 補發（正數）或扣回（負數）；一次最多 ±50 點，扣回不能讓餘額變成負數。body: { manager_id, delta, note } */
export async function adjustManagerQuota(adminId, body) {
  if (!isQuotaUuid(body.manager_id)) throw new ApiError(400, '缺少或不正確的玩家 ID')
  const parsed = parseAdjustment({ delta: body.delta, note: body.note })
  if (parsed.error) throw new ApiError(400, parsed.error)

  const { data: admin } = await repo.findManagerName(adminId)
  const result = await adjustQuota({ managerId: body.manager_id, delta: parsed.delta, note: parsed.note, adminName: admin?.name, adminId })
  if (result.error) throw new ApiError(result.status || 500, result.error)
  return { balance: result.balance, delta: parsed.delta }
}

/** 某位玩家的額度增減明細（新到舊） */
export async function getQuotaHistoryOf(managerId, rawLimit) {
  if (!isQuotaUuid(managerId)) throw new ApiError(400, '缺少或不正確的玩家 ID')
  const limit = Math.min(Math.max(parseInt(rawLimit || '50', 10) || 50, 1), 200)
  const [{ history, error }, bal] = await Promise.all([getQuotaHistory(managerId, limit), getQuotaBalance(managerId)])
  if (error) throw new ApiError(500, friendlyError(error, undefined, true))
  return { balance: bal.balance ?? 0, history: history.map((h) => ({ ...h, reason_label: QUOTA_REASON_LABEL[h.reason] || h.reason })) }
}

// ───────────── 移轉隊伍（換經理人，#175）─────────────
// 聯盟管理員／共同管理員：送出「接手隊伍請求」，對方登入接受後才移轉（見 membership 領域）；季中也可以。
// 網站管理員（不論是不是這個聯盟的成員）：可以送請求，也可以協助直接移轉（mode: 'direct'）。
const normalizeId = (value) => String(value ?? '').trim()
const NOT_ADMIN = '只有聯盟的管理員或共同管理員可以執行這個操作'

// actor 來自 withApi 的 leagueMember：{ userId, role（在這個聯盟的角色，不是成員時 null）, isSiteAdmin }
async function transferActor(actor) {
  const isSiteAdmin = Boolean(actor?.isSiteAdmin) || (await isSiteAdminFresh(actor?.userId))
  if (!isSiteAdmin && !LEAGUE_ADMIN_ROLES.includes(actor?.role)) throw new ApiError(403, NOT_ADMIN)
  return { ...actor, isSiteAdmin }
}

function checkPair(leagueId, oldManagerId, newManagerId) {
  if (!leagueId || !oldManagerId || !newManagerId) throw new ApiError(400, '缺少 leagueId、old_manager_id 或 new_manager_id')
  if (oldManagerId === newManagerId) throw new ApiError(400, '原玩家與新玩家不能是同一人')
}

// 管理員不能被移轉；副管理員的隊伍只有聯盟管理員（Commissioner）或網站管理員能移轉（#175、#267）
function checkOldMemberRole(oldRole, actor) {
  if (oldRole === 'Commissioner') throw new ApiError(403, '管理員不能被移轉')
  if (oldRole === 'Co-Commissioner' && actor.role !== 'Commissioner' && !actor.isSiteAdmin) throw new ApiError(403, '只有聯盟管理員可以移轉副管理員的隊伍')
}

// 新玩家：可以用註冊信箱或使用者 ID（和「邀請玩家」相同）
const newTargetOf = (src) => normalizeId(src?.new_identifier ?? src?.new_manager_id ?? src?.new_player_id ?? src?.target_manager_id)
const oldTargetOf = (src) => normalizeId(src?.old_manager_id ?? src?.old_player_id ?? src?.source_manager_id)

async function loadPair(leagueId, actor, oldManagerId, newIdentifier) {
  if (!leagueId || !oldManagerId || !newIdentifier) checkPair(leagueId, oldManagerId, newIdentifier)
  const { data: oldMember, error: oldMemberError } = await repo.findMemberWithName(leagueId, oldManagerId)
  if (oldMemberError || !oldMember) throw new ApiError(404, '原玩家不是這個聯盟的成員')
  checkOldMemberRole(oldMember.role, actor)
  const target = await findTransferTarget(newIdentifier)
  checkPair(leagueId, oldManagerId, target.manager_id)
  const { data: existing } = await repo.findMemberId(leagueId, target.manager_id)
  if (existing) throw new ApiError(409, '新玩家已經是這個聯盟的成員')
  return { oldMember, target }
}

/**
 * GET：
 *   · 不帶參數 → 這個聯盟還在等對方回覆的接手請求 { requests, can_direct }
 *   · ?old_manager_id=…&new_identifier=（信箱或使用者 ID；舊參數 new_manager_id 也接受）→ 預覽兩邊的名稱、這支隊伍是否已有等待中的請求
 */
export async function previewTransfer(leagueId, rawActor, query = {}) {
  const actor = await transferActor(rawActor)
  const oldManagerId = oldTargetOf(query)
  const newIdentifier = newTargetOf(query)
  // 選秀進行中不能移轉（#477）：一併回傳，畫面可以提前停用入口並顯示原因；真正的檢查在送出／接受／直接移轉時再做一次
  const availability = await getTransferAvailability(leagueId)
  if (!oldManagerId && !newIdentifier) {
    return { ...(await listTransferRequests(leagueId)), can_direct: actor.isSiteAdmin, ...availability }
  }
  const { oldMember, target } = await loadPair(leagueId, actor, oldManagerId, newIdentifier)
  const { requests } = await listTransferRequests(leagueId)
  const pending = requests.find((r) => r.old_manager_id === oldManagerId) || null
  return {
    league_id: leagueId,
    old_manager_id: oldManagerId,
    new_manager_id: target.manager_id,
    old_manager_name: oldMember.managers?.name || oldMember.nickname || oldManagerId,
    old_member_role: oldMember.role,
    new_manager_name: target.name || target.manager_id,
    can_direct: actor.isSiteAdmin,
    ...availability,
    pending_request: pending && { id: pending.id, new_manager_name: pending.new_manager_name, expires_at: pending.expires_at },
  }
}

/**
 * POST：
 *   · { old_manager_id, new_identifier | new_manager_id } → 送出接手請求（對方接受後才移轉）
 *   · 同上加 mode: 'direct' → 網站管理員協助直接移轉（寫入在 membership 領域的 transfer_league_manager 單一交易）
 *   · { action: 'cancel', request_id } → 取消一筆還在等待的請求
 * body 的舊欄位名稱（old_player_id、new_player_id、source_manager_id、target_manager_id）照樣接受。
 */
export async function transferManager(leagueId, rawActor, body = {}) {
  const actor = await transferActor(rawActor)
  if (body?.action === 'cancel') return cancelTransferRequest(leagueId, body.request_id)

  const oldManagerId = oldTargetOf(body)
  const newIdentifier = newTargetOf(body)
  checkPair(leagueId, oldManagerId, newIdentifier)
  if (!isUuid(oldManagerId)) throw new ApiError(400, '玩家代碼格式不正確')
  const direct = body?.mode === 'direct'
  if (direct && !actor.isSiteAdmin) throw new ApiError(403, '只有網站管理員可以不經對方同意直接移轉；請改用「送出接手請求」')

  const { target } = await loadPair(leagueId, actor, oldManagerId, newIdentifier)
  const newManagerId = target.manager_id

  if (direct) {
    const { updatedTables } = await transferLeagueManager(leagueId, oldManagerId, newManagerId)
    await cancelTeamTransferRequests(leagueId, oldManagerId)
    return { message: '玩家移轉完成', mode: 'direct', league_id: leagueId, old_manager_id: oldManagerId, new_manager_id: newManagerId, updated_tables: updatedTables }
  }

  const made = await createTransferRequest(leagueId, { oldManagerId, newManagerId, requestedBy: actor.userId })
  return {
    message: '已送出接手請求，對方接受後才會移轉',
    mode: 'request',
    league_id: leagueId,
    old_manager_id: oldManagerId,
    new_manager_id: newManagerId,
    new_manager_name: target.name || newManagerId,
    ...made,
  }
}
