import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { getTaiwanDateString, taiwanToday, addTaiwanDays, taiwanDayStart, taiwanDayEnd } from '@/lib/shared/taiwanDate'
import { getNaLimit } from '@/lib/shared/rosterSlots'
import { isWaiverClosed, WAIVER_CLOSED_TEXT, parseWaiverDays } from '@/lib/shared/waiver'
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams'
import { checkEliminatedStatus } from '@/lib/server/domains/standings'
import { loadBoxscoreRows } from '@/lib/server/boxscoreRows'
import { processAddDrop } from './addDrop'
import { loadRoster } from '@/lib/server/loaders/roster'
import { loadAcquisitionSummary } from '@/lib/server/loaders/acquisitions'
import { loadOwnerships } from '@/lib/server/loaders/ownership'
import { loadWatched } from '@/lib/server/loaders/watched'
import * as repo from './repo'

// 名單：查詢、移動、加人丟人、釋出、本週加人次數、異動紀錄、Waiver 申請、關注名單。
// 呼叫端（route）已經確認身分與角色；錯誤丟 ApiError（訊息與狀態碼和原本的 route 相同）。

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const dbFail = (error) => new ApiError(500, friendlyError(error))

// ───────────── 直接交給 loader 的查詢 ─────────────
export const getRoster = (leagueId, managerId, gameDate) => loadRoster(leagueId, managerId, gameDate)
export const getAcquisitionSummary = (leagueId, managerId) => loadAcquisitionSummary(leagueId, managerId)
export const getOwnerships = (leagueId) => loadOwnerships(leagueId)
export const getWatched = (leagueId, managerId) => loadWatched(leagueId, managerId)

// ───────────── 加人／丟人 ─────────────
// 驗證與寫入在 ./addDrop.js（資料庫 add_drop_player 單一交易）；回傳 Response。
export function addDrop(args) {
  return processAddDrop(args)
}

// 只加不丟（ownership POST）：沒指定格位時預設 BN
export function addPlayer({ leagueId, managerId, playerId, position, requestId = null }) {
  if (!leagueId || !playerId || !managerId) throw new ApiError(400, '缺少聯盟編號、球員編號或玩家編號')
  return processAddDrop({ leagueId, managerId, addPlayerId: playerId, dropPlayerId: null, requestedSlot: position || 'BN', requestId })
}

// ───────────── 名單移動 ─────────────
const isBenchSlot = (position) => ['BN', 'NA'].includes(position)
const isEligibleForNaSwap = (status) => {
  const s = (status || '').toUpperCase()
  return s.includes('MN') || s.includes('MINOR') || s === 'NA' || s.includes('DEREGISTERED') || s === 'DR' || s === 'D' || s.includes('UNREGISTERED') || s === 'NR'
}

export async function moveRoster(leagueId, { managerId, playerId, targetPosition, currentPosition, gameDate, swapWithPlayerId }) {
  if (!managerId || !playerId || !targetPosition || !gameDate) throw new ApiError(400, '缺少必要欄位')
  const todayStr = getTaiwanDateString()
  if (gameDate < todayStr) throw new ApiError(400, '不能修改過去日期的陣容')

  const [rosterRes, playerRes, settingsRes, statusRes] = await Promise.all([
    repo.listRosterForDay(leagueId, managerId, gameDate),
    repo.findPlayerTeam(playerId),
    repo.findLeagueRosterPositions(leagueId),
    targetPosition === 'NA' ? repo.findRealLifeStatus(playerId) : repo.noData(),
  ])
  if (rosterRes.error) throw rosterRes.error
  const currentRosterData = rosterRes.data || []

  const ownRow = currentRosterData.find((p) => p.player_id === playerId)
  const effectiveCurrentPosition = ownRow?.position || currentPosition
  if (!effectiveCurrentPosition) throw new ApiError(400, '找不到這位球員在所選日期的陣容位置')

  // 當天比賽開打後的鎖定規則（球員「今天」所屬的球隊；轉隊有預約生效日時，生效日前後各用各的）
  const playerTeam = teamOn(await getTeamHistory(), playerId, todayStr, playerRes.data?.team)
  if (playerTeam && gameDate === todayStr) {
    const { data: gameData } = await repo.findTeamGame(leagueId, playerTeam, gameDate)
    if (gameData) {
      const isGameStarted = new Date() >= new Date(gameData.time)
      const isPostponed = gameData.is_postponed === true
      if (isGameStarted && !isPostponed) {
        if (!isBenchSlot(effectiveCurrentPosition)) throw new ApiError(400, '比賽開打後，不能移動先發球員')
        if (!isBenchSlot(targetPosition)) throw new ApiError(400, '比賽開打後，不能把板凳球員換上先發')
      }
    }
  }

  // 守位人數上限
  let naLimit = 0
  let targetLimit = 0
  const positions = settingsRes.data?.roster_positions
  if (positions) {
    naLimit = getNaLimit(positions)
    targetLimit = positions[targetPosition] || 0
    if (targetPosition === 'BN') targetLimit = 999 // BN 實質無上限
  }

  // 移到 NA 的資格：一軍（MAJOR）不能移到 NA
  if (targetPosition === 'NA') {
    const pStatus = statusRes.data?.status || 'Active'
    if (pStatus.toUpperCase() === 'MAJOR') throw new ApiError(400, '這位球員是一軍（MAJOR）身分，不能移到 NA')
  }

  // 直接移動還是交換
  const occupants = currentRosterData.filter((p) => p.position === targetPosition)
  const updates = []
  let isFull = false
  if (targetPosition === 'NA') isFull = occupants.length >= naLimit
  else if (targetPosition !== 'BN') isFull = occupants.length >= targetLimit

  if (!isFull && !swapWithPlayerId) {
    updates.push({ player_id: playerId, new_position: targetPosition })
  } else {
    let targetOccupant = null
    if (swapWithPlayerId) targetOccupant = occupants.find((p) => p.player_id === swapWithPlayerId)
    else if (occupants.length > 0) targetOccupant = occupants[0] // 沒指定就和第一位交換（舊行為）
    if (!targetOccupant) throw new ApiError(400, '這個位置已滿，請選擇要交換的球員')

    // 被換下來的球員能不能去主球員原本的守位
    // 守位用共用的 getPositionMap（二刀流以投手為準）；查詢出錯會丟出，不會在不知道守位的情況下把人移去 BN 寫進資料庫
    const [targetStatusRes, occupantPosMap] = await Promise.all([
      repo.findRealLifeStatus(targetOccupant.player_id),
      repo.positionMap([targetOccupant.player_id]),
    ])
    const targetStatus = targetStatusRes.data?.status || 'Active'
    const occupantPosList = occupantPosMap[targetOccupant.player_id]
    const occupantPositions = occupantPosList ? occupantPosList.split(',').map((s) => s.trim()) : []
    occupantPositions.push('BN') // 每個人都能去 BN
    if (targetOccupant.player.batter_or_pitcher === 'batter') occupantPositions.push('Util')
    else if (targetOccupant.player.batter_or_pitcher === 'pitcher') occupantPositions.push('P')
    if (isEligibleForNaSwap(targetStatus)) occupantPositions.push('NA')
    const canSwap = occupantPositions.includes(effectiveCurrentPosition)

    updates.push({ player_id: playerId, new_position: targetPosition }) // 主球員一定移動
    updates.push({ player_id: targetOccupant.player_id, new_position: canSwap ? effectiveCurrentPosition : 'BN' }) // 換不過去就退到 BN，不讓整個操作失敗
  }

  // 寫入（#104）：改當天並把整份陣容覆蓋到之後每一天，資料庫同一個交易（roster_move）；任何一步失敗整段回滾
  // 兩個同時進來的移動會各自通過上面鎖外的人數檢查，所以把這次會影響到的守位（目標守位、被換下來的球員要去的守位）的上限一起交給資料庫，
  // 在鎖內寫入後重新計算，超過就整個交易回滾（#382）。BN 沒有上限；沒有設定上限的守位不檢查。
  const limits = {}
  const addLimit = (pos) => {
    if (!positions || pos === 'BN') return
    const max = pos === 'NA' ? naLimit : positions[pos]
    if (Number(max) > 0) limits[pos] = Number(max)
  }
  for (const u of updates) addLimit(u.new_position)
  const { data: moved, error: moveError } = await repo.rosterMoveRpc(leagueId, managerId, gameDate, updates, limits)
  if (moveError) {
    if (/^limit_exceeded:position:/.test(moveError.message || '')) throw new ApiError(409, '這個位置剛剛被填滿了，請重新整理後再試一次')
    if (moveError.code === 'P0001') throw new ApiError(409, '陣容剛剛有變動，請重新整理後再試一次') // 球員已經不在這一天的名單上，整個操作已回滾
    console.error('Move Roster rpc error:', moveError)
    throw dbFail(moveError)
  }
  if (!moved?.ok) throw new ApiError(moved?.status || 500, moved?.error || '移動失敗')
  return { updates }
}

// ───────────── 釋出球員（DROP）─────────────
// 設為 Waiver 或直接刪除（同日加入又釋出、Waiver 天數 0 → 直接回 FA）。
// #382：驗證（淘汰、先發鎖定、Waiver 天數）在這裡，寫入（刪名單、往後同步、刪持有／轉 Waiver、記 DROP）
// 全部交給資料庫的 drop_player 同一個交易；以前是分五步寫入，任何一步中斷都會留下「持有但不在名單上」或少記 DROP。
// requestId：冪等鍵。前端對同一個動作用同一個 id（逾時／斷線後重送也一樣）；已經成功過就回「已完成」，不會再丟一次。
export async function dropPlayer({ leagueId, managerId, playerId, hideTest = false, requestId = null }) {
  if (!leagueId || !playerId || !managerId) throw new ApiError(400, '缺少聯盟編號、球員編號或玩家編號')
  // 這個 request id 已經成功丟過 → 不套用淘汰限制：第一次已提交、回應遺失，重送的幾十秒內聯盟結算把隊伍標成淘汰，
  // 不能把「已完成」的操作回成 403（add-drop 的重送預查也在淘汰檢查之前）。資料庫的冪等判斷會回 replayed，不會再寫入。
  let alreadyDone = false
  if (requestId) {
    const { data: done } = await repo.findDropByRequest(leagueId, managerId, playerId, requestId)
    alreadyDone = !!done
  }
  // 被淘汰的隊伍不能再加人丟人（與 add-drop 相同）
  if (!alreadyDone) {
    const { isEliminated, reason } = await checkEliminatedStatus(leagueId, managerId)
    if (isEliminated) throw new ApiError(403, reason || '這支隊伍已被淘汰')
  }

  const { data: ownership, error: checkError } = await repo.findOwnership(leagueId, playerId)
  if (checkError) {
    console.error('Check ownership error:', checkError)
    throw new ApiError(500, '確認球員持有狀態失敗')
  }
  const mine = ownership && ownership.manager_id === managerId
  // 帶 requestId 的重送：第一次可能已經成功（球員已不在名單上），讓資料庫用冪等鍵判斷，不在這裡直接回 404／403
  if (!mine && !requestId) {
    if (!ownership) throw new ApiError(404, '這個聯盟裡沒有這位球員')
    throw new ApiError(403, '這位球員不是你的')
  }

  const now = new Date()
  const todayStr = getTaiwanDateString(now)
  let mode = 'delete'
  let offWaiverDate = null
  if (mine) {
    // 先發球員在比賽開打後不能釋出
    const checkDateStr = taiwanToday()
    const { data: dropPlayerInfo } = await repo.findDropPlayer(playerId)
    if (dropPlayerInfo) {
      const { data: rosterPos } = await repo.findRosterPosition(leagueId, managerId, playerId, checkDateStr)
      if (rosterPos && !['BN', 'NA'].includes(rosterPos.position)) {
        const dropTeamToday = teamOn(await getTeamHistory(), playerId, checkDateStr, dropPlayerInfo.team)
        const { data: teamGame } = await repo.findTeamGameTime(leagueId, dropTeamToday, checkDateStr, { anonymous: hideTest })
        if (teamGame && teamGame.time && !teamGame.is_postponed && new Date() >= new Date(teamGame.time)) {
          throw new ApiError(400, `無法釋出 ${dropPlayerInfo.name}：比賽已開打，且他在先發陣容中（${rosterPos.position}）`)
        }
      }
    }

    const { data: leagueSettings, error: settingsError } = await repo.findWaiverUnfreezeTime(leagueId)
    if (settingsError || !leagueSettings) {
      console.error('Failed to fetch league settings:', settingsError)
      throw new ApiError(500, '讀取聯盟設定失敗')
    }
    const waiverDays = parseWaiverDays(leagueSettings.waiver_players_unfreeze_time) // 可能是 "2 day(s)" 或數字
    const acquiredStr = getTaiwanDateString(new Date(ownership.acquired_at))
    if (acquiredStr === todayStr || waiverDays === 0) {
      // 同日 add & drop、或 Waiver 天數 0：直接刪除持有紀錄（回到 FA）
      mode = 'delete'
    } else {
      // 非同日 → 設為 Waiver，off_waiver = 台灣今天 + waiver 天數 + 1
      mode = 'waiver'
      offWaiverDate = addTaiwanDays(now, waiverDays > 0 ? waiverDays + 1 : 0)
    }
  }

  const { data: result, error: rpcError } = await repo.dropPlayerRpc({
    p_league_id: leagueId, p_manager_id: managerId, p_player_id: playerId,
    p_drop_mode: mode, p_off_waiver: offWaiverDate, p_today: todayStr, p_request_id: requestId || crypto.randomUUID(),
  })
  if (rpcError) {
    console.error('drop_player rpc error:', rpcError)
    throw new ApiError(500, '釋出球員失敗')
  }
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '釋出球員失敗')

  if (result.action === 'waiver') return { message: '球員已移到 Waiver', action: 'waiver', off_waiver: result.off_waiver || offWaiverDate, ...(result.replayed ? { replayed: true } : {}) }
  return { message: ownership && ownership.acquired_at && getTaiwanDateString(new Date(ownership.acquired_at)) === todayStr ? '球員已釋出（同日加入又釋出）' : '球員已釋出（立即釋出）', action: 'deleted', ...(result.replayed ? { replayed: true } : {}) }
}

// ───────────── 本週加人次數（批次）─────────────
export async function getBulkAcquisitions(leagueId, rawManagerIds) {
  let managerIds = Array.isArray(rawManagerIds) ? [...new Set(rawManagerIds.map((id) => String(id).trim()).filter(Boolean))] : []
  // 只回傳這個聯盟成員的資料：傳來的 manager_ids 一律和成員名單取交集（不能用來查別人的加人次數）
  const { data: memberRows, error: membersError } = await repo.listMemberIds(leagueId)
  if (membersError) throw membersError
  const memberIdSet = new Set((memberRows || []).map((m) => String(m.manager_id).trim()).filter(Boolean))
  managerIds = managerIds.length === 0 ? [...memberIdSet] : managerIds.filter((id) => memberIdSet.has(id))
  if (managerIds.length === 0) return { acquisitionsByManager: {} }

  const { data: settings, error: settingsError } = await repo.findMaxAcquisitions(leagueId)
  if (settingsError) throw settingsError
  const acq = await repo.acquisitionUsage({
    leagueId, managerIds, date: taiwanToday(),
    maxAcquisitionsPerWeek: settings?.max_acquisitions_per_week, strict: true,
  })
  const acquisitionsByManager = {}
  managerIds.forEach((managerId) => {
    const usage = acq.usage[managerId] || 0
    acquisitionsByManager[managerId] = {
      usage,
      limit: acq.limit === Infinity ? 'No Maximum' : acq.limit,
      remaining: acq.limit === Infinity ? 'Unlimited' : Math.max(0, acq.limit - usage),
      week: acq.range,
    }
  })
  return { acquisitionsByManager }
}

// ───────────── 異動紀錄 ─────────────
export async function getTransactions(leagueId) {
  const [transRes, waiverRes, membersRes] = await Promise.all([
    repo.listTransactions(leagueId), repo.listFinishedWaivers(leagueId, taiwanToday()), repo.listNicknames(leagueId),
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
    const { data: players, error: pError } = await repo.listPlayersByIds(Array.from(playerIds))
    const posMap = await repo.positionMap(playerIds) // 守位（分批、平行查詢，出錯會丟出）
    if (!pError && players) players.forEach((p) => { playerMap[p.player_id] = { ...p, position_list: posMap[p.player_id] } })
  }
  const memberMap = {}
  membersRes.data.forEach((m) => { memberMap[m.manager_id] = m.nickname })

  return {
    transactions: transRes.data.map((t) => ({ ...t, player: playerMap[t.player_id] || { name: 'Unknown' }, manager: { nickname: memberMap[t.manager_id] || 'Unknown' } })),
    waivers: waiverRes.data.map((w) => ({
      ...w,
      player: playerMap[w.player_id] || { name: 'Unknown' },
      drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
      manager: { nickname: memberMap[w.manager_id] || 'Unknown' },
    })),
  }
}

// ───────────── 本週 IP 與加人次數 ─────────────
// source = 'boxscore'：本週 IP 改用官網逐局資料（cpbl_game_boxscores）算：先發位置（非 BN／IL／NA／SUSP）投手在官網資料的局數加總
async function weeklyIpFromBoxscores(leagueId, managerId, weekStart, weekEnd) {
  const { data: roster, error } = await repo.listActivePitcherRows(leagueId, managerId, weekStart, weekEnd)
  if (error) throw new Error(error.message)
  const activeByDate = new Map()
  for (const r of roster || []) {
    const d = String(r.game_date).slice(0, 10)
    if (!activeByDate.has(d)) activeByDate.set(d, new Set())
    activeByDate.get(d).add(String(r.player_id))
  }
  const perDay = await Promise.all([...activeByDate.keys()].map((d) => loadBoxscoreRows(d).then((r) => ({ d, rows: r.pitching }))))
  let outs = 0
  for (const { d, rows } of perDay) {
    for (const row of rows) {
      if (!activeByDate.get(d).has(String(row.player_id))) continue
      const ip = Number(row.innings_pitched) || 0
      outs += Math.floor(ip) * 3 + Math.round((ip - Math.floor(ip)) * 10)
    }
  }
  return Math.floor(outs / 3) + (outs % 3) / 10
}

export async function getWeeklyIp(leagueId, managerId, { date, source } = {}) {
  if (!managerId) throw new ApiError(400, '缺少玩家編號')
  const todayTw = date || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  const { row: weekData } = await repo.leagueWeek(leagueId, todayTw)
  if (!weekData) return { ip: 0, weekNumber: null, addCount: 0 }

  const boxscoreIp = source === 'boxscore' ? await weeklyIpFromBoxscores(leagueId, managerId, weekData.week_start, weekData.week_end) : null
  const { data: statsData } = await repo.findWeeklyIp(leagueId, managerId, weekData.week_number)
  // 本週加人次數（ADD + WAIVER ADD）
  const { count: addCount } = await repo.countAcquisitionsBetween(
    leagueId, managerId, taiwanDayStart(weekData.week_start).toISOString(), taiwanDayEnd(weekData.week_end).toISOString())
  return {
    ip: boxscoreIp ?? statsData?.p_ip ?? 0,
    weekNumber: weekData.week_number,
    weekStart: weekData.week_start,
    weekEnd: weekData.week_end,
    addCount: addCount || 0,
  }
}

// ───────────── Waiver 申請 ─────────────
export async function addWaiverClaim({ league_id, manager_id, player_id, drop_player_id, off_waiver }) {
  if (!league_id || !manager_id || !player_id) throw new ApiError(400, '缺少必要欄位')
  const { isEliminated, reason } = await checkEliminatedStatus(league_id, manager_id)
  if (isEliminated) throw new ApiError(403, reason || '這支隊伍已被淘汰')

  // 要丟掉的球員必須是申請人自己的球員（不信任前端傳來的 drop_player_id）
  if (drop_player_id) {
    if (typeof drop_player_id !== 'string' || !UUID_RE.test(drop_player_id)) throw new ApiError(400, '球員ID格式錯誤')
    const { data: dropRow, error: dropError } = await repo.findOwnedPlayer(league_id, drop_player_id, manager_id)
    if (dropError) throw dbFail(dropError)
    if (!dropRow) throw new ApiError(400, '要丟掉的球員不是你隊上的球員')
  }

  // 以資料庫裡球員目前的解凍日為準，不信任前端傳來的值
  const { data: ownRow } = await repo.findWaiverOwnership(league_id, player_id)
  if (ownRow?.manager_id) throw new ApiError(409, '這位球員已被其他玩家擁有，不能申請 Waiver') // 只有「Waiver 中」（有列、沒有擁有者）才能申請
  if (!ownRow) throw new ApiError(409, '這位球員已經是自由球員（FA），請直接 Add，不用申請 Waiver')
  if (isWaiverClosed(ownRow?.off_waiver)) throw new ApiError(400, WAIVER_CLOSED_TEXT)

  // 申請寫入的解凍日以資料庫為準（#203）：請求裡的 off_waiver 只用來比對，函式發現不同會回 409
  let offWaiverDate = null
  if (off_waiver) {
    const d = new Date(off_waiver)
    if (Number.isNaN(d.getTime())) throw new ApiError(400, '解凍日格式錯誤')
    offWaiverDate = d.toISOString().split('T')[0]
  }
  // 優先序與寫入由資料庫 add_waiver_claim 在同一個交易完成，對該經理人上鎖（#111）
  const { data: result, error } = await repo.addWaiverClaimRpc({
    p_league_id: league_id, p_manager_id: manager_id, p_player_id: player_id, p_drop_player_id: drop_player_id || null, p_off_waiver: offWaiverDate || null,
  })
  if (error) throw dbFail(error)
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '送出申請失敗')
  return { data: result.claim }
}

const isCancelled = (status) => /^cancel/i.test(status || '')

export async function listMyClaims(leagueId, managerId) {
  if (!leagueId || !managerId) throw new ApiError(400, '缺少聯盟編號或玩家編號')
  const { data, error } = await repo.listPendingClaims(leagueId, managerId)
  if (error) throw dbFail(error)

  // 處理日期就是「今天」（台灣時間）的已處理申請（成功／失敗）也一併回傳；取消的不顯示
  const todayTW = taiwanToday()
  const { data: doneData, error: doneError } = await repo.listClaimsDoneOn(leagueId, managerId, todayTW)
  if (doneError) throw dbFail(doneError)
  const done = (doneData || []).filter((c) => !isCancelled(c.status))

  // 同一位球員今天在這個聯盟的其他玩家的結果（只給已處理的，不洩漏還在排隊的申請；不含對方要 Drop 誰）
  const playerIds = [...new Set(done.map((c) => c.player_id))]
  const othersByPlayer = {}
  if (playerIds.length > 0) {
    const { data: othersData } = await repo.listOthersClaimsOn(leagueId, managerId, todayTW, playerIds)
    const finished = (othersData || []).filter((o) => !isCancelled(o.status))
    const mgrIds = [...new Set(finished.map((o) => o.manager_id))]
    const nicknames = {}
    if (mgrIds.length > 0) {
      const { data: members } = await repo.listNicknamesOf(leagueId, mgrIds)
      ;(members || []).forEach((m) => { nicknames[m.manager_id] = m.nickname })
    }
    finished.forEach((o) => {
      ;(othersByPlayer[o.player_id] ||= []).push({ nickname: nicknames[o.manager_id] || '其他玩家', status: o.status, waiver_rank: o.waiver_rank ?? null })
    })
    Object.values(othersByPlayer).forEach((list) => list.sort((a, b) => (a.waiver_rank ?? 999) - (b.waiver_rank ?? 999)))
  }
  return { claims: [...(data || []), ...done.map((c) => ({ ...c, others: othersByPlayer[c.player_id] || [] }))] }
}

// 取消申請：刪除與「同一個解凍日剩下的申請重編成 1..N」由資料庫 remove_waiver_claim 同一個交易完成（只能刪自己的；#111）
export async function cancelClaim(managerId, claimId) {
  if (!claimId || !managerId) throw new ApiError(400, '缺少 claim_id 或 manager_id')
  const { data: result, error } = await repo.removeWaiverClaimRpc(managerId, claimId)
  if (error) throw dbFail(error)
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '取消失敗')
  return {}
}

// claims_order: [{ id, priority }]；依優先序排好後整批交給資料庫 reorder_waiver_claims（最多 100 筆、必須都是自己的待處理申請；#111）
export async function reorderClaims(managerId, claimsOrder) {
  if (!claimsOrder || !Array.isArray(claimsOrder) || !managerId) throw new ApiError(400, '請求內容格式錯誤')
  if (claimsOrder.length > 100 || claimsOrder.some((c) => !c || typeof c.id !== 'string' || !UUID_RE.test(c.id))) throw new ApiError(400, '請求內容格式錯誤')
  const orderedIds = [...claimsOrder].sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0)).map((c) => c.id)
  const { data: result, error } = await repo.reorderWaiverClaimsRpc(managerId, orderedIds)
  if (error) throw dbFail(error)
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '排序失敗')
  return {}
}

// ───────────── 關注名單 ─────────────
export async function watchPlayer({ league_id, manager_id, player_id }) {
  if (!league_id || !manager_id || !player_id) throw new ApiError(400, '缺少必要欄位')
  const { data, error } = await repo.insertWatched({ league_id, manager_id, player_id })
  if (error) {
    if (error.code === '23505') throw new ApiError(409, '這位球員已經在關注名單裡') // 已經在關注名單
    console.error('Error adding to watchlist:', error)
    throw dbFail(error)
  }
  return { watched: data }
}

export async function unwatchPlayer({ league_id, manager_id, player_id }) {
  if (!league_id || !manager_id || !player_id) throw new ApiError(400, '缺少必要欄位')
  const { error } = await repo.deleteWatched(league_id, manager_id, player_id)
  if (error) {
    console.error('Error removing from watchlist:', error)
    throw dbFail(error)
  }
  return {}
}
