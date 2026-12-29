import 'server-only'
// 加入聯盟的共用檢查與寫入（直接加入、管理員核准公開加入申請都用這裡）。資料存取在 repo.js。
import { ApiError } from '@/lib/shared/apiError'
import { isSiteAdmin } from '@/lib/server/auth'
import { loadCreateCutoff } from '@/lib/server/createSeasonGate'
import { joinClosedMessage } from '@/lib/shared/createCutoff'
import * as repo from './repo'

/**
 * 日期把關（#507）：過了「最晚可選開始計分日」（今天 > lastOptionDate，沒有往前推 5 天）之後，所有加入聯盟的方式都擋下，
 * 包含邀請連結、接受邀請、公開加入與申請、管理員核准申請。網站管理員（actorId 是做這件事的人）不受限。
 * 擋下丟 ApiError(403, reason: 'season-closed')；讀不到賽季日期時不放行（500）。沒有可選日期（賽季週次表還沒建）時不知道賽季，不擋。
 * 資料庫函式 join_league 本身不改（維持應用層把關）；它只有 service_role 能執行。
 */
export async function assertJoinSeasonOpen({ actorId = null, today } = {}) {
  let cutoff
  try {
    ;({ cutoff } = await loadCreateCutoff({ today }))
  } catch (e) {
    console.error('讀取賽季日期失敗:', e)
    throw new ApiError(500, '無法確認是否開放加入聯盟，請稍後再試')
  }
  if (!cutoff.pastLastOption) return
  try {
    if (actorId && (await isSiteAdmin(actorId, { fresh: true }))) return
  } catch (e) {
    console.error('檢查網站管理員失敗:', e)
    throw new ApiError(500, '無法確認是否開放加入聯盟，請稍後再試')
  }
  throw new ApiError(403, joinClosedMessage(cutoff), { reason: 'season-closed' })
}

/**
 * 這個聯盟現在能加入嗎？
 * 不能加入時丟 ApiError（狀態碼＋中文訊息）；可以時回傳 { settings, memberIds, reservedIds, seasonChecked }（settings 是整列 league_settings）。
 *   actorId：做這件事的人（加入者、接受邀請的人、核准申請的管理員、發邀請的管理員），給日期把關判斷網站管理員例外。
 *   skipSeason：背景整理用（settleStaleJoinRequests），不做日期把關——否則過了最晚可選日，待審的申請會被整理成「已拒絕」，
 *   而我們希望它們維持待審（只是不能再核准）。
 */
export async function checkLeagueJoinable(leagueId, { actorId = null, skipSeason = false, today } = {}) {
  const { data: status, error: statusError } = await repo.findLeagueStatus(leagueId)
  if (statusError || !status) throw new ApiError(404, '找不到這個聯盟')
  if (status !== 'pre-draft') throw new ApiError(400, '這個聯盟已經選秀完成，球季已開始')

  const { data: finalized } = await repo.findFinalizedIfAny(leagueId)
  if (finalized) throw new ApiError(403, '這個聯盟已鎖定隊伍名單，請聯絡管理員解除鎖定')

  if (!skipSeason) await assertJoinSeasonOpen({ actorId, today })

  const { data: settings, error: settingsError } = await repo.findLeagueSettings(leagueId)
  if (settingsError || !settings) throw new ApiError(500, '讀取聯盟設定失敗')

  const { data: members, error: membersError } = await repo.listMemberIds(leagueId)
  if (membersError) throw new ApiError(500, '讀取聯盟成員失敗')

  const memberIds = (members || []).map((m) => m.manager_id)
  return { settings, memberIds, reservedIds: await loadReservedIds(leagueId, memberIds), seasonChecked: !skipSeason }
}

/**
 * 被「邀請中」預留的席位：有待處理邀請、而且還不是成員的人。邀請一發出就先占一個席位，
 * 這樣名額快滿時，其他人（邀請碼、公開加入、核准申請）才不會把被邀請的人擠掉。
 * 邀請資料表還沒建（SQL 未執行）或讀取失敗時當作沒有預留。
 */
export async function loadReservedIds(leagueId, memberIds = null) {
  const { data, error } = await repo.listPendingInviteManagerIds(leagueId)
  if (error || !data) return []
  let inLeague = memberIds
  if (!inLeague) {
    const { data: members } = await repo.listMemberIds(leagueId)
    inLeague = (members || []).map((m) => m.manager_id)
  }
  const have = new Set(inLeague)
  return [...new Set(data.map((r) => r.manager_id))].filter((id) => !have.has(id))
}

/**
 * 這個人現在能不能占一個席位？席位 = 成員 + 別人的待處理邀請；他自己有邀請的話，那個席位本來就是他的。
 * 不行時丟 ApiError(400)（給 joinable 用，需要 memberIds、reservedIds、settings.max_teams）。
 */
export function checkSeatFor(joinable, managerId) {
  const max = Number(joinable.settings?.max_teams) || 0
  const members = joinable.memberIds.length
  const others = (joinable.reservedIds || []).filter((id) => id !== managerId).length
  if (members >= max) throw new ApiError(400, '聯盟名額已滿')
  if (members + others >= max) {
    throw new ApiError(400, `聯盟名額已被邀請中的玩家預留（${others} 位受邀的人還沒回覆）。請等對方回覆，或請管理員先取消邀請`)
  }
}

/** join_league 函式的回傳（或錯誤）→ 呼叫端用的 { ok } 或 { error, status }（純函式，方便測試） */
export function mapJoinRpcResult(data, error) {
  if (error) { console.error('[join_league]', error); return { error: '加入聯盟失敗', status: 500 } }
  if (!data || typeof data !== 'object') return { error: '加入聯盟失敗', status: 500 }
  if (data.ok) return { ok: true }
  return { error: data.error || '加入聯盟失敗', status: Number(data.status) || 500 }
}

/**
 * 把人加進聯盟（失敗丟 ApiError）。呼叫前 route 已經先用 checkLeagueJoinable／checkSeatFor 檢查過（為了給使用者清楚的訊息），
 * 真正的「檢查名額＋新增成員」交給資料庫函式 join_league 在同一個交易、對這個聯盟上鎖後再做一次，
 * 同時加入的人不會把人數擠過上限（#112）。
 * 這是「新增成員」唯一的出口（直接加入、接受邀請、核准申請都走這裡），所以日期把關（#507）在這裡再做一次當最後一道：
 * 呼叫端已經用 checkLeagueJoinable 檢查過（joinable.seasonChecked）就不重複查；沒傳 joinable 或沒檢查過就在這裡補查。
 */
export async function insertLeagueMember(leagueId, managerId, { actorId = managerId, joinable = null, today } = {}) {
  if (!joinable?.seasonChecked) await assertJoinSeasonOpen({ actorId, today })
  const { data, error } = await repo.joinLeagueRpc(leagueId, managerId)
  const result = mapJoinRpcResult(data, error)
  if (result.error) throw new ApiError(result.status, result.error)
}

/**
 * 清掉「已經沒意義」的待審申請（聯盟設定／狀態在申請之後改變時用）：
 *   · 申請人已經是成員（例如後來用邀請連結加入、或審核改成不需要後直接加入）→ 標成 approved
 *   · 聯盟已經不能加入（已選秀／已開打、或隊伍名單已鎖定）→ 標成 rejected
 * 其他情況（例如審核開關被關掉、聯盟改成不公開）申請照舊保留，由管理員自己決定核准或拒絕。
 * 資料表還沒建時不報錯。
 */
export async function settleStaleJoinRequests(leagueId, managerId = null) {
  const { data: pending, error } = await repo.listPendingJoinRequestIds(leagueId, managerId)
  if (error || !pending || pending.length === 0) return
  const now = new Date().toISOString()
  let joinable
  try {
    joinable = await checkLeagueJoinable(leagueId, { skipSeason: true })
  } catch (e) {
    if (!(e instanceof ApiError)) throw e
    if (e.status === 404 || e.status === 500) return // 查不到就不動它
    await repo.settleJoinRequests(pending.map((r) => r.id), 'rejected', now)
    return
  }
  const already = pending.filter((r) => joinable.memberIds.includes(r.manager_id)).map((r) => r.id)
  if (already.length) {
    await repo.settleJoinRequests(already, 'approved', now)
  }
}
