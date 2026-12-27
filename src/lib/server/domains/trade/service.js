import 'server-only'
import { assertLeagueMember } from '@/lib/server/auth'
import { checkEliminatedStatus } from '@/lib/server/domains/standings'
import { defaultPositionList } from '@/lib/server/playerPositions'
import { ApiError } from '@/lib/shared/apiError'
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'
import { isTradeDeadlinePassed, TRADE_DEADLINE_PASSED_MESSAGE } from '@/lib/shared/tradeDeadline'
import { validateTradeShape, validateTradeParties } from '@/lib/shared/tradeValidation'
import { vetoPlan } from '@/lib/shared/tradeVeto'
import * as repo from './repo'

// 交易的業務規則。身分（userId）由 route 的 withApi／requireSelf 確認後傳進來；
// 錯誤一律丟 ApiError（或資料庫原始錯誤，由 withApi 轉成中文）。

/** 提出交易（發起人 = userId） */
export async function proposeTrade(userId, { leagueId, recipientId, initiatorPlayerIds, recipientPlayerIds }) {
  // 雙方都必須是這個聯盟的成員，交易的球員必須各自屬於提案的那一方（不信任前端傳來的名單）
  const shapeError = validateTradeShape({ initiatorId: userId, recipientId, initiatorIds: initiatorPlayerIds, recipientIds: recipientPlayerIds })
  if (shapeError) throw new ApiError(shapeError.status, shapeError.error)
  const allIds = [...initiatorPlayerIds, ...recipientPlayerIds]
  const [{ data: memberRows, error: memberError }, { data: ownRows, error: ownError }] = await Promise.all([
    repo.getMemberIds(leagueId, [userId, recipientId]),
    repo.getOwnerRows(leagueId, allIds),
  ])
  if (memberError) throw memberError
  if (ownError) throw ownError
  const partyError = validateTradeParties({
    initiatorId: userId,
    recipientId,
    initiatorIds: initiatorPlayerIds,
    recipientIds: recipientPlayerIds,
    memberIds: (memberRows || []).map((m) => m.manager_id),
    owners: new Map((ownRows || []).map((r) => [String(r.player_id), r.manager_id])),
  })
  if (partyError) throw new ApiError(partyError.status, partyError.error)

  // 交易截止日：截止日當天還可以，過了當天就不行；一律用台灣日期，和資料庫的 auto_cancel_expired_trades／process_accepted_trades 一致
  const { data: leagueSettings, error: settingsError } = await repo.getLeagueSettings(leagueId, 'trade_end_date')
  if (!settingsError && leagueSettings && isTradeDeadlinePassed(leagueSettings.trade_end_date)) {
    throw new ApiError(400, '已超過交易截止日，無法再提出交易')
  }

  // 淘汰鎖定（聯盟設定「鎖定已淘汰隊伍」為是）：發起人或對象任何一方已淘汰都不能再提出交易，和回應交易（respondToTrade）一致
  const initiatorCheck = await checkEliminatedStatus(leagueId, userId)
  if (initiatorCheck.isEliminated) throw new ApiError(403, '交易發起人的隊伍已被淘汰')
  const recipientCheck = await checkEliminatedStatus(leagueId, recipientId)
  if (recipientCheck.isEliminated) throw new ApiError(403, '交易對象的隊伍已被淘汰')

  const { error } = await repo.insertPendingTrade({
    league_id: leagueId,
    status: 'pending',
    initiator_manager_id: userId,
    recipient_manager_id: recipientId,
    initiator_player_ids: initiatorPlayerIds,
    recipient_player_ids: recipientPlayerIds,
  })
  if (error) throw error
  return {}
}

/** 回應交易：cancel（發起人）、reject／accept（接收人） */
export async function respondToTrade(userId, { tradeId, action }) {
  const { data: trade, error: fetchError } = await repo.getTrade(tradeId)
  if (fetchError || !trade) throw new ApiError(404, '找不到這筆交易')
  if (trade.status !== 'pending') throw new ApiError(400, '這筆交易已經處理完畢')

  // 必須還是這個聯盟的成員（已退出聯盟的人不能再回應交易）
  if (trade.league_id) await assertLeagueMember(userId, trade.league_id)

  if (trade.league_id) {
    const initiatorCheck = await checkEliminatedStatus(trade.league_id, trade.initiator_manager_id)
    if (initiatorCheck.isEliminated) throw new ApiError(403, '交易發起人的隊伍已被淘汰')
    const recipientCheck = await checkEliminatedStatus(trade.league_id, trade.recipient_manager_id)
    if (recipientCheck.isEliminated) throw new ApiError(403, '交易對象的隊伍已被淘汰')
  }

  const transition = repo.makeTradeTransition(tradeId)
  const isInitiator = trade.initiator_manager_id === userId
  const isRecipient = trade.recipient_manager_id === userId

  if (action === 'cancel') {
    if (!isInitiator) throw new ApiError(403, '只有發起人可以取消')
    await transition({ status: 'cancelled' })
    return { status: 'cancelled' }
  }

  if (action === 'reject') {
    if (!isRecipient) throw new ApiError(403, '只有收到提案的人可以拒絕')
    await transition({ status: 'rejected' })
    return { status: 'rejected' }
  }

  if (action === 'accept') {
    if (!isRecipient) throw new ApiError(403, '只有收到提案的人可以接受')

    const { data: leagueSettings, error: settingsError } = await repo.getLeagueSettings(trade.league_id, '*')
    if (settingsError || !leagueSettings) {
      console.error('Settings error:', settingsError)
      throw new ApiError(404, '找不到聯盟設定')
    }

    // 截止日過了（台灣日期）就不能再接受；這筆交易也不會履行，直接標成「超過交易大限自動取消」（和資料庫的 auto_cancel_expired_trades 同一個狀態）
    if (isTradeDeadlinePassed(leagueSettings.trade_end_date)) {
      await transition({ status: 'auto canceled - deadline past' }).catch((e) => { if (!(e instanceof ApiError)) console.error('[trade/respond] deadline cancel failed', e) })
      throw new ApiError(400, TRADE_DEADLINE_PASSED_MESSAGE)
    }

    const tradeReview = leagueSettings.trade_review || 'League votes'
    const tradeRejectTimeStr = leagueSettings.trade_reject_time // 例如 "1 day"、"2 days"
    const tradeRejectPercentage = leagueSettings.trade_reject_percentage || '50%'

    // process_at ＝ 現在 ＋ trade_reject_time 換成的小時（沒設定視為 0）
    const processAt = new Date()
    let additionalHours = 0
    if (tradeRejectTimeStr) {
      const daysMatch = tradeRejectTimeStr.match(/(\d+)\s*days?/)
      if (daysMatch) additionalHours = parseInt(daysMatch[1]) * 24
    }
    processAt.setHours(processAt.getHours() + additionalHours)

    await transition({
      status: 'accepted',
      accepted_at: new Date(),
      process_at: processAt,
      trade_review: tradeReview,
      trade_reject_percentage: tradeRejectPercentage,
    })
    return { status: 'accepted', message: '交易已接受，等待審核' }
  }

  throw new ApiError(400, '無效的動作')
}

/** 否決一筆已接受的交易 */
export async function vetoTrade(userId, { tradeId }) {
  const { data: trade, error: fetchError } = await repo.getTrade(tradeId, 'league_id, status, veto_votes, initiator_manager_id, recipient_manager_id, trade_review')
  if (fetchError || !trade) throw new ApiError(404, '找不到這筆交易')
  if (trade.status !== 'accepted') throw new ApiError(400, '這筆交易目前不是已接受狀態')

  const { data: settings } = await repo.getLeagueSettings(trade.league_id, 'trade_review, trade_end_date')

  // 截止日過了，這筆已接受的交易不會再履行（資料庫會自動取消），否決已經沒有意義
  if (settings && isTradeDeadlinePassed(settings.trade_end_date)) throw new ApiError(400, TRADE_DEADLINE_PASSED_MESSAGE)

  // 以交易被接受當下記下的審核方式為準（排程履行時用的也是這一個）；舊資料沒有才退回聯盟現在的設定
  const reviewRule = trade.trade_review || settings?.trade_review || 'League votes'
  if (reviewRule === 'No review') throw new ApiError(400, '這個聯盟沒有開啟否決功能')

  // 必須是這個聯盟的成員（查不到成員不再預設當成一般成員，直接拒絕）
  const { role } = await assertLeagueMember(userId, trade.league_id)

  // 誰可以否決：當事人不行；「管理員審核」只有 Commissioner（不含 Co-Commissioner）；已投過不能再投
  const currentVotes = trade.veto_votes || []
  const plan = vetoPlan({
    reviewRule, role, userId, votes: currentVotes,
    initiatorId: trade.initiator_manager_id, recipientId: trade.recipient_manager_id,
  })
  if (plan.error) throw new ApiError(plan.error.status, plan.error.message)

  // 「管理員審核」：管理員一否決就立即取消這筆交易（不等審核期結束）；沒否決的交易由排程在審核期結束時照常履行
  if (plan.mode === 'commissioner') {
    const done = await repo.commissionerVeto(tradeId, userId, currentVotes)
    if (!done) throw new ApiError(409, '這筆交易的狀態已經改變（可能已經成立或被取消），無法否決')
    return { status: 'vetoed', veto_votes: [...new Set([...currentVotes, userId])], message: '已否決，這筆交易已取消' }
  }

  // 資料庫一次寫入（兩個人同時投票不會互相覆蓋）。
  // 只有這一條路徑：函式出錯（含權限或設定錯誤）一律往上丟成 500 留下 log，不退回「讀出再寫回」的舊做法（#207）。
  const { data: votes, error: rpcError } = await repo.addVeto(tradeId, userId)
  if (rpcError) throw rpcError
  if (!votes) throw new ApiError(409, '投票沒有成功：你已經投過票，或這筆交易的狀態已經改變')
  return { veto_votes: votes }
}

/** 這位經理人進行中的交易（pending／accepted）。呼叫端要先確認身分 */
export async function listActiveTrades(leagueId, managerId) {
  const { data: trades, error } = await repo.listActiveTradesFor(leagueId, managerId)
  if (error) throw error
  return { trades }
}

/** 進行中的交易數量 */
export async function countActiveTrades(leagueId, managerId) {
  const { count, error } = await repo.countActiveTradesFor(leagueId, managerId)
  if (error) throw error
  return { count: count || 0 }
}

/** 交易視窗用的完整清單：這位經理人看得到的交易（含球員資料與數據）、聯盟設定、審核規則。呼叫端要先確認身分與成員資格 */
export async function listTradesForViewer(leagueId, managerId, timeWindow) {
  const { data: settings, error: settingsError } = await repo.getLeagueSettings(leagueId, 'roster_positions, batter_stat_categories, pitcher_stat_categories')
  if (settingsError) console.error('Error fetching league settings:', settingsError)

  const { data: members } = await repo.listMemberNicknames(leagueId)
  const memberMap = {}
  if (members) members.forEach((m) => { memberMap[m.manager_id] = m.nickname })

  const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000)

  // 看得到：自己參與的交易，以及（已接受、審核期中的）全聯盟交易
  const { data: trades, error: tradesError } = await repo.listLeagueTradesWithNames(leagueId)

  const { data: viewerMember } = await repo.getMemberRole(leagueId, managerId)
  const viewerRole = viewerMember?.role || 'member'

  const { data: tradeSettings } = await repo.getLeagueSettings(leagueId, 'trade_review, trade_reject_percentage')
  const tradeReview = tradeSettings?.trade_review || 'League votes'
  const tradeRejectPercentage = tradeSettings?.trade_reject_percentage || '50%'

  if (tradesError) throw tradesError

  const filteredTrades = (trades || []).filter((t) => {
    const isParticipant = t.initiator_manager_id === managerId || t.recipient_manager_id === managerId

    // 待回應的交易只有雙方看得到
    if (t.status === 'pending') return isParticipant

    // 被拒絕／取消的交易也只有雙方看得到，而且只留 48 小時
    if (t.status === 'rejected' || t.status === 'cancelled' || t.status === 'canceled') {
      const updatedAt = t.updated_at ? new Date(t.updated_at) : new Date(t.created_at)
      return isParticipant && updatedAt > fortyEightHoursAgo
    }

    // 已接受的交易在審核／否決期間全聯盟都看得到
    if (t.status === 'accepted') return true

    // 其他已結束的交易只顯示 48 小時
    const updatedAt = t.updated_at ? new Date(t.updated_at) : new Date(t.created_at)
    return updatedAt > fortyEightHoursAgo
  })

  if (filteredTrades.length > 0) {
    const playerIds = new Set()
    filteredTrades.forEach((t) => {
      if (t.initiator) t.initiator.nickname = memberMap[t.initiator_manager_id] || t.initiator.name
      if (t.recipient) t.recipient.nickname = memberMap[t.recipient_manager_id] || t.recipient.name
      if (Array.isArray(t.initiator_player_ids)) t.initiator_player_ids.forEach((id) => playerIds.add(id))
      if (Array.isArray(t.recipient_player_ids)) t.recipient_player_ids.forEach((id) => playerIds.add(id))
    })
    const ids = Array.from(playerIds)

    if (ids.length > 0) {
      const { data: playersData } = await repo.getPlayersBasic(ids)
      const posMap = await repo.getPositions(ids)
      const { data: batterStats } = await repo.getBatterSummaries(timeWindow, ids)
      const { data: pitcherStats } = await repo.getPitcherSummaries(timeWindow, ids)

      if (playersData) {
        const playerMap = {}
        const statsMap = {}
        if (batterStats) batterStats.forEach((s) => { statsMap[s.player_id] = s })
        if (pitcherStats) pitcherStats.forEach((s) => { statsMap[s.player_id] = s })

        playersData.forEach((p) => {
          playerMap[p.player_id] = {
            ...p,
            position: posMap[p.player_id] || defaultPositionList(p.batter_or_pitcher),
            stats: statsMap[p.player_id] || {},
          }
        })

        filteredTrades.forEach((t) => {
          t.initiator_players = (t.initiator_player_ids || []).map((id) => playerMap[id] || { player_id: id, name: 'Unknown' })
          t.recipient_players = (t.recipient_player_ids || []).map((id) => playerMap[id] || { player_id: id, name: 'Unknown' })
        })
      }
    }
  }

  return {
    trades: filteredTrades,
    settings: {
      roster_positions: normalizeRosterPositions(settings?.roster_positions || {}),
      batter_stat_categories: settings?.batter_stat_categories || [],
      pitcher_stat_categories: settings?.pitcher_stat_categories || [],
    },
    viewer_role: viewerRole,
    trade_review: tradeReview,
    trade_reject_percentage: tradeRejectPercentage,
    total_member_count: members?.length || 0,
  }
}
