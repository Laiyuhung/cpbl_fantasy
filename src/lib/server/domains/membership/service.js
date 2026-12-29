import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { LEAGUE_ADMIN_ROLES } from '@/lib/server/auth'
import { inviteCodeFor, inviteCodeExpiresAt, isValidInviteCode } from '@/lib/server/inviteCode'
import { checkLeagueJoinable, checkSeatFor, loadReservedIds, insertLeagueMember, settleStaleJoinRequests, assertJoinSeasonOpen } from './join'
import { isMissingSchema, RENEW_SQL_HINT, checkRenewable, loadRenewSource } from './renew'
import { getQuotaBalance, getQuotaHistory } from './quota'
import { isTestLeague } from '@/lib/server/testData'
import { notify } from '@/lib/server/notify'
import { normalizeLeagueSettings } from '@/lib/shared/leagueSettings'
import { memberRemovalBlock } from '@/lib/shared/memberRemoval'
import { transferBlock } from '@/lib/shared/teamTransfer'
import * as repo from './repo'

// 成員、邀請、加入申請、續約資訊、建立聯盟額度。
// 呼叫端（route）已經確認身分與角色；這裡只管規則。錯誤丟 ApiError（訊息與狀態碼和原本的 route 相同）。

const REMIND_COOLDOWN_HOURS = 6
const DAILY_INVITE_LIMIT = 30 // 每個聯盟 24 小時內最多發出幾筆邀請（防止亂發、取消再發洗版）
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ───────────── 邀請連結 ─────────────
// 誰能取得：聯盟設定「邀請權限」= Commissioner Only → 管理員／共同管理員（網站管理員也可以）；Managers can invite → 所有成員。
export async function getInviteLink(leagueId, { role, isSiteAdmin }) {
  const { data: settings } = await repo.findInvitePermissions(leagueId)
  const commissionerOnly = String(settings?.invite_permissions || '').toLowerCase() === 'commissioner only'
  if (commissionerOnly && !isSiteAdmin && !LEAGUE_ADMIN_ROLES.includes(role)) throw new ApiError(403, '這個聯盟只有管理員可以邀請成員')
  const code = inviteCodeFor(leagueId)
  return { code, path: `/league/${leagueId}/join?code=${code}`, expires_at: inviteCodeExpiresAt() }
}

// ───────────── 加入聯盟 ─────────────
// 兩條路：① 邀請連結（帶 code）直接加入；② 公開加入（聯盟設為公開，可能需管理員審核）；③ 管理員直接邀請（league_invites）。
export async function joinLeague(leagueId, managerId, { code, action, expect_approval: expectApproval } = {}) {
  if (!leagueId || !managerId) throw new ApiError(400, '缺少聯盟編號或玩家編號')

  // 婉拒邀請
  if (action === 'decline') {
    const { data: declined, error } = await repo.declinePendingInvite(leagueId, managerId)
    if (error) throw new ApiError(500, '婉拒失敗，請稍後再試')
    if (!declined?.length) throw new ApiError(404, '沒有待處理的邀請')
    return { declined: true }
  }

  const joinable = await checkLeagueJoinable(leagueId, { actorId: managerId })
  const { settings, memberIds } = joinable

  // 有待處理的邀請（資料表還沒建時當作沒有）
  const { data: invite } = await repo.findMyPendingInviteId(leagueId, managerId)
  const viaInvite = Boolean(invite) || isValidInviteCode(leagueId, typeof code === 'string' ? code.trim() : '')
  // 測試聯盟不開放公開加入，只能邀請（避免正式上線後有人誤闖）
  const isPublic = normalizeLeagueSettings(settings).isPublic && !(await isTestLeague(leagueId))
  if (!viaInvite && !isPublic) {
    const hadCode = typeof code === 'string' && code.trim() !== ''
    throw new ApiError(403,
      hadCode ? '這個邀請連結已經過期（邀請碼每天更新），請向聯盟管理員重新索取今天的邀請連結' : '這個聯盟不開放公開加入，需要邀請連結才能加入',
      { code: hadCode ? 'INVITE_CODE_EXPIRED' : 'INVITE_CODE_REQUIRED' })
  }

  if (memberIds.includes(managerId)) throw new ApiError(400, '你已經是這個聯盟的成員了')

  // 畫面上顯示的是「申請加入」還是「加入」，要跟現在實際的審核設定一致
  const needsApprovalNow = !viaInvite && normalizeLeagueSettings(settings).requiresJoinApproval
  if (typeof expectApproval === 'boolean' && expectApproval !== needsApprovalNow) {
    throw new ApiError(409,
      needsApprovalNow
        ? '這個聯盟剛改成需要管理員審核，現在按下去會是「送出申請」而不是直接加入。請確認後再按一次「申請加入」。'
        : '這個聯盟已不需要審核，現在按下去會直接加入。請確認後再按一次「加入聯盟」。',
      { code: 'APPROVAL_CHANGED', needs_approval: needsApprovalNow })
  }
  // 席位 = 成員 + 邀請中的人（被邀請的人先占一個席位，不會被其他人擠掉）
  checkSeatFor(joinable, managerId)

  // 公開加入且聯盟要求審核 → 只送出申請
  if (needsApprovalNow) {
    const { data: existing } = await repo.findMyPendingJoinRequest(leagueId, managerId)
    if (existing) return { pending: true, message: '你已經送出申請，請等待管理員審核' }
    const { error: reqError } = await repo.insertJoinRequest(leagueId, managerId)
    if (reqError) {
      console.error('Join request error:', reqError)
      throw new ApiError(500, '送出申請失敗')
    }
    return { pending: true, message: '申請已送出，等聯盟管理員審核通過後就會加入' }
  }

  await insertLeagueMember(leagueId, managerId, { actorId: managerId, joinable })
  await settleStaleJoinRequests(leagueId, managerId) // 之前如果有待審申請，這次直接加入後就算完成
  await repo.acceptPendingInvites(leagueId, managerId) // 加入後，掛著的邀請就算已接受（會通知管理員）
  return { message: '成功加入聯盟' }
}

// 我在這個聯盟有沒有待審核的加入申請／邀請（加入頁顯示「等待審核中」用）
export async function getJoinStatus(leagueId, managerId, code) {
  await settleStaleJoinRequests(leagueId, managerId)
  const { data } = await repo.findMyPendingJoinRequestFull(leagueId, managerId)
  const { data: invite } = await repo.findMyPendingInvite(leagueId, managerId)
  // 別人的待處理邀請占掉的席位數（被邀請的人自己的席位不算）
  const reserved = await loadReservedIds(leagueId)
  const reservedOthers = reserved.filter((id) => id !== managerId).length
  // 這個人按下去會是「申請加入」還是直接「加入」
  const { data: ls } = await repo.findJoinApprovalSetting(leagueId)
  const trimmed = (code || '').trim()
  const needsApproval = normalizeLeagueSettings(ls).requiresJoinApproval && !invite && !isValidInviteCode(leagueId, trimmed)
  return { needs_approval: needsApproval, pending: Boolean(data), requested_at: data?.created_at || null, invited: Boolean(invite), invite_id: invite?.id || null, invited_at: invite?.created_at || null, reserved_others: reservedOthers }
}

// ───────────── 專屬邀請頁（/invite/<id>）─────────────
const NOT_YOURS = '這個邀請連結無效，或這個邀請不是給你的。請確認你登入的是被邀請的帳號。'

async function loadMyInvite(inviteId, userId) {
  if (!UUID_RE.test(inviteId)) throw new ApiError(404, NOT_YOURS)
  const { data } = await repo.findInviteById(inviteId)
  if (!(data && data.manager_id === userId)) throw new ApiError(404, NOT_YOURS)
  return data
}

export async function getMyInvite(inviteId, userId) {
  const invite = await loadMyInvite(inviteId, userId)
  const [{ data: league }, { data: members }, { data: inviter }] = await Promise.all([
    repo.findLeagueSummary(invite.league_id),
    repo.listMemberIds(invite.league_id),
    repo.findManagerName(invite.invited_by),
  ])
  const alreadyMember = (members || []).some((m) => m.manager_id === userId)
  // 還在等回覆的邀請：聯盟還能不能加入（選秀完成、鎖定名單就失效）
  let blockedReason = ''
  if (invite.status === 'pending' && !alreadyMember) {
    try {
      checkSeatFor(await checkLeagueJoinable(invite.league_id, { actorId: userId }), userId)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      blockedReason = e.message
    }
  }
  return {
    invite: { id: invite.id, status: invite.status, created_at: invite.created_at, decided_at: invite.decided_at },
    league: league ? { ...league, member_count: (members || []).length } : null,
    inviter_name: inviter?.name || null,
    already_member: alreadyMember,
    blocked_reason: blockedReason,
  }
}

export async function respondToMyInvite(inviteId, userId, action) {
  const invite = await loadMyInvite(inviteId, userId)
  if (!['accept', 'decline'].includes(action)) throw new ApiError(400, '不支援的動作')
  if (invite.status !== 'pending') {
    const text = { accepted: '你已經接受這個邀請了', declined: '你已經婉拒這個邀請了', cancelled: '這個邀請已被管理員取消' }[invite.status] || '這個邀請已經處理過了'
    throw new ApiError(409, text, { status: invite.status })
  }
  if (action === 'decline') {
    const { data, error } = await repo.declineInviteById(invite.id)
    if (error) throw new ApiError(500, friendlyError(error, '婉拒失敗，請稍後再試'))
    if (!data?.length) throw new ApiError(409, '這個邀請已經被處理過了')
    return { declined: true }
  }
  // 接受：和邀請連結加入一樣的檢查（聯盟還在選秀前、名單沒鎖定），席位是替他保留的
  const joinable = await checkLeagueJoinable(invite.league_id, { actorId: userId })
  if (!joinable.memberIds.includes(userId)) {
    checkSeatFor(joinable, userId)
    await insertLeagueMember(invite.league_id, userId, { actorId: userId, joinable })
  }
  await settleStaleJoinRequests(invite.league_id, userId)
  await repo.acceptInviteById(invite.id)
  return { accepted: true, league_id: invite.league_id }
}

// ───────────── 加入審核（管理員）─────────────
export async function listJoinRequests(leagueId) {
  await settleStaleJoinRequests(leagueId)
  const { data: ls } = await repo.findJoinApprovalSetting(leagueId)
  const requiresApproval = normalizeLeagueSettings(ls).requiresJoinApproval
  const { data, error } = await repo.listPendingJoinRequests(leagueId)
  if (error) return { requests: [], unavailable: true, requires_approval: requiresApproval } // 資料表還沒建（SQL 未執行）：當作沒有申請
  const ids = (data || []).map((r) => r.manager_id)
  const { data: managers } = ids.length ? await repo.listManagerNames(ids) : { data: [] }
  const nameBy = Object.fromEntries((managers || []).map((m) => [m.manager_id, m.name]))
  return { requests: (data || []).map((r) => ({ ...r, name: nameBy[r.manager_id] || '—' })), requires_approval: requiresApproval }
}

// body: { request_id, action: 'approve' | 'reject' }
export async function decideJoinRequest(leagueId, reviewerId, { request_id: requestId, action } = {}) {
  if (!requestId || !['approve', 'reject'].includes(action)) throw new ApiError(400, '缺少申請編號或動作')
  const { data: req } = await repo.findJoinRequest(leagueId, requestId)
  if (!req) throw new ApiError(404, '找不到這筆申請')
  if (req.status !== 'pending') throw new ApiError(409, '這筆申請已經處理過了')

  // 過了最晚可選開始計分日就不能再核准（之前還沒處理的申請也一樣；拒絕不受限）。要在「搶」申請之前擋，被擋下時申請維持待審、不會被改動。
  if (action === 'approve') await assertJoinSeasonOpen({ actorId: reviewerId })

  // 先「搶」到這筆申請（條件式更新）：兩位管理員同時按，只有一個會成功
  const { data: claimed } = await repo.claimJoinRequest(requestId, action === 'approve' ? 'approved' : 'rejected', reviewerId)
  if (!claimed || claimed.length === 0) throw new ApiError(409, '這筆申請已經被其他管理員處理了')

  if (action === 'approve') {
    // 任何一步不能做（聯盟不能加入、名額滿、寫入失敗）：把申請還原成待審，再把原因回給管理員
    try {
      const joinable = await checkLeagueJoinable(leagueId, { actorId: reviewerId })
      // 已經是成員了（例如又用邀請連結加入）：申請視為完成，不用再寫入
      if (!joinable.memberIds.includes(req.manager_id)) {
        try {
          checkSeatFor(joinable, req.manager_id)
        } catch (e) {
          if (e instanceof ApiError) throw new ApiError(e.status, `${e.message}，無法核准`)
          throw e
        }
        await insertLeagueMember(leagueId, req.manager_id, { actorId: reviewerId, joinable })
      }
    } catch (e) {
      await repo.restoreJoinRequest(requestId)
      throw e
    }
  }
  return { action }
}

// ───────────── 邀請管理（管理員）─────────────
// 邀請會先占一個席位（成員 + 邀請中 ≤ 隊伍數上限）
function roomFor(joinable) {
  const max = Number(joinable.settings?.max_teams) || 0
  return { max, members: joinable.memberIds.length, reserved: (joinable.reservedIds || []).length, room: max - joinable.memberIds.length - (joinable.reservedIds || []).length }
}
function fullMessage(r, wanted) {
  return r.room <= 0
    ? `名額已滿：${r.members} 位成員 + ${r.reserved} 位邀請中 = 上限 ${r.max} 隊。要邀請別人，請先取消其中一個邀請`
    : `名額不足：目前 ${r.members} 位成員 + ${r.reserved} 位邀請中，上限 ${r.max} 隊，最多還能再邀請 ${r.room} 人（這次想邀請 ${wanted} 人）`
}

// 用註冊信箱或使用者 ID 找人。找不到、格式不對都回 { error }
async function findManagerByIdentifier(raw) {
  const text = String(raw || '').trim()
  if (!text) return { error: '請輸入對方的註冊信箱或使用者 ID' }
  if (text.includes('@')) {
    const escaped = text.replace(/[\\%_]/g, (c) => `\\${c}`)
    const { data } = await repo.findManagersByEmail(escaped)
    if (!data?.length) return { error: '找不到這位玩家，請確認註冊信箱是否正確' }
    if (data.length > 1) return { error: '這個信箱對應到多個帳號，請改用使用者 ID 邀請' }
    return { manager: data[0] }
  }
  if (UUID_RE.test(text)) {
    const { data } = await repo.findManagerById(text.toLowerCase())
    return data ? { manager: data } : { error: '找不到這位玩家，請確認使用者 ID 是否正確' }
  }
  return { error: '請輸入對方的註冊信箱（含 @）或使用者 ID（個人資料頁可以複製）' }
}

// 最近一次提醒（或邀請）的時間，算冷卻用
async function lastRemindAt(inviteIds) {
  const out = {}
  if (!inviteIds.length) return out
  const { data } = await repo.listRemindNotifications()
  for (const n of data || []) {
    const id = String(n.dedupe_key).split(':')[1]
    if (inviteIds.includes(id) && !out[id]) out[id] = n.created_at
  }
  return out
}

async function settleInvites(leagueId) {
  // 已經是成員（例如用邀請連結加入）但邀請還掛著 → 標成已接受
  const { data: pend } = await repo.listPendingInvites(leagueId)
  if (!pend?.length) return pend || []
  const { data: members } = await repo.listMemberIds(leagueId)
  const inLeague = new Set((members || []).map((m) => m.manager_id))
  const done = pend.filter((p) => inLeague.has(p.manager_id)).map((p) => p.id)
  if (done.length) await repo.acceptInvites(done)
  return pend.filter((p) => !inLeague.has(p.manager_id))
}

export async function listInvites(leagueId) {
  const { data: settings } = await repo.findInviteSettings(leagueId)
  const { data: members } = await repo.listMemberIds(leagueId)
  const memberIds = new Set((members || []).map((m) => m.manager_id))

  const probe = await repo.probeInvites()
  if (probe.error) {
    if (isMissingSchema(probe.error)) return { unavailable: true, pending: [], candidates: [], max_teams: settings?.max_teams || 0, member_count: memberIds.size }
    throw probe.error
  }

  const pendingRows = await settleInvites(leagueId)
  const ids = [...new Set(pendingRows.map((p) => p.manager_id))]
  const { data: full } = await repo.listPendingInvitesFull(leagueId)
  const nameIds = [...new Set([...(full || []).flatMap((r) => [r.manager_id, r.invited_by]).filter(Boolean)])]
  const { data: mgrs } = nameIds.length ? await repo.listManagerNames(nameIds) : { data: [] }
  const nameBy = Object.fromEntries((mgrs || []).map((m) => [m.manager_id, m.name]))
  const reminded = await lastRemindAt((full || []).map((r) => r.id))
  const pending = (full || []).filter((r) => ids.includes(r.manager_id)).map((r) => {
    const last = reminded[r.id] || r.created_at
    return {
      id: r.id, manager_id: r.manager_id, name: nameBy[r.manager_id] || '—', created_at: r.created_at, invited_by_name: nameBy[r.invited_by] || null,
      last_reminded_at: reminded[r.id] || null, can_remind_at: new Date(new Date(last).getTime() + REMIND_COOLDOWN_HOURS * 3600 * 1000).toISOString(),
    }
  })

  // 可以邀請的人：續開來源聯盟的成員，扣掉已經加入的、已經被邀請的
  let candidates = []
  if (settings?.renewed_from) {
    const { data: old } = await repo.listMembersWithNickname(settings.renewed_from)
    const invited = new Set(pending.map((p) => p.manager_id))
    candidates = (old || []).filter((m) => !memberIds.has(m.manager_id) && !invited.has(m.manager_id)).map((m) => ({ manager_id: m.manager_id, name: m.nickname || '—' }))
  }
  return { pending, candidates, max_teams: settings?.max_teams || 0, member_count: memberIds.size }
}

// 寫入失敗：資料表還沒建 → 503 提示；其他 → 500 中文訊息
const writeFail = (error, fallback) => (isMissingSchema(error) ? new ApiError(503, RENEW_SQL_HINT) : new ApiError(500, friendlyError(error, fallback)))

// body.action：invite（續開來源成員）／invite_by（信箱或 ID）／remind／cancel
export async function manageInvites(leagueId, actorId, body = {}) {
  if (body.action === 'cancel') {
    if (!body.invite_id) throw new ApiError(400, '缺少邀請編號')
    const { data: inv } = await repo.findPendingInviteOf(leagueId, body.invite_id)
    const { data, error } = await repo.cancelInvite(leagueId, body.invite_id)
    if (error) throw writeFail(error, '取消邀請失敗')
    if (!data?.length) throw new ApiError(409, '這筆邀請已經處理過了（對方可能已接受或婉拒）')
    // 提醒通知也一併收回（只刪還沒讀的；已經推到手機的收不回來）
    if (inv?.manager_id) await repo.deleteUnreadRemindNotifications(inv.manager_id, body.invite_id)
    return {}
  }

  if (body.action === 'remind') {
    if (!body.invite_id) throw new ApiError(400, '缺少邀請編號')
    const { data: inv } = await repo.findPendingInviteForRemind(leagueId, body.invite_id)
    if (!inv) throw new ApiError(409, '這筆邀請已經處理過了（對方可能已接受、婉拒或已取消）')
    await checkLeagueJoinable(leagueId, { actorId })
    const last = (await lastRemindAt([inv.id]))[inv.id] || inv.created_at
    const nextAt = new Date(last).getTime() + REMIND_COOLDOWN_HOURS * 3600 * 1000
    if (Date.now() < nextAt) {
      const hrs = Math.ceil((nextAt - Date.now()) / 3600000)
      throw new ApiError(429, `剛提醒過了，約 ${hrs} 小時後才能再提醒`)
    }
    const [{ data: lg }, { data: me }] = await Promise.all([repo.findLeagueName(leagueId), repo.findManagerName(actorId)])
    const dedupe = `invite-remind:${inv.id}:${Date.now()}`
    const { error: rpcErr } = await notify({
      managerId: inv.manager_id, leagueId, kind: 'league',
      title: `提醒：「${lg?.league_name || '聯盟'}」還在等你回覆邀請`,
      body: `${me?.name || '管理員'} 邀請你加入，點進去看規則並決定要不要加入`,
      link: `/invite/${inv.id}`, dedupe,
    })
    if (rpcErr) throw new ApiError(500, friendlyError(rpcErr, '提醒失敗'))
    // 邀請提醒不受對方的個別開關與靜音影響；只有管理員把全站通知總開關關閉時才不會產生，要誠實回報
    const { data: made } = await repo.findNotificationByDedupe(inv.manager_id, dedupe)
    if (!made) return { delivered: false, message: '網站的通知目前被管理員暫停，沒有送出提醒，請改用其他方式聯絡對方' }
    return { delivered: true, message: '已重新提醒' }
  }

  if (body.action === 'invite_by') {
    const found = await findManagerByIdentifier(body.identifier)
    if (found.error) throw new ApiError(404, found.error)
    const target = found.manager
    const joinable = await checkLeagueJoinable(leagueId, { actorId })
    if (joinable.memberIds.includes(target.manager_id)) throw new ApiError(400, `${target.name} 已經是聯盟成員了`)
    const { data: existing } = await repo.findPendingInviteByTarget(leagueId, target.manager_id)
    if (existing) throw new ApiError(409, `已經邀請過 ${target.name} 了，可以在下方按「再提醒」`)
    const r = roomFor(joinable)
    if (r.room < 1) throw new ApiError(400, fullMessage(r, 1))
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
    const { count: recent } = await repo.countInvitesSince(leagueId, since)
    if ((recent || 0) >= DAILY_INVITE_LIMIT) throw new ApiError(429, `今天發出的邀請太多了（24 小時內最多 ${DAILY_INVITE_LIMIT} 筆），請明天再試`)
    const { error } = await repo.insertInvites({ league_id: leagueId, manager_id: target.manager_id, invited_by: actorId })
    if (error) throw writeFail(error, '邀請失敗')
    return { invited: 1, name: target.name }
  }

  if (body.action === 'invite') {
    const ids = [...new Set((Array.isArray(body.manager_ids) ? body.manager_ids : []).filter((x) => typeof x === 'string'))]
    if (!ids.length) throw new ApiError(400, '請選擇要邀請的人')
    const joinable = await checkLeagueJoinable(leagueId, { actorId })

    const { data: settings } = await repo.findRenewedFrom(leagueId)
    if (!settings?.renewed_from) throw new ApiError(400, '這個聯盟不是續開來的，請用邀請連結邀請玩家')
    const { data: old } = await repo.listMemberIds(settings.renewed_from)
    const allowed = new Set((old || []).map((m) => m.manager_id))
    if (ids.some((id) => !allowed.has(id))) throw new ApiError(400, '只能邀請續開來源聯盟的成員')
    const fresh = ids.filter((id) => !joinable.memberIds.includes(id))
    if (!fresh.length) throw new ApiError(400, '選的人都已經是聯盟成員了')

    const rows = fresh.map((manager_id) => ({ league_id: leagueId, manager_id, invited_by: actorId }))
    // 已經有 pending 的就略過（唯一索引），其他照常寫入
    const { data: existing } = await repo.listPendingInvitesAmong(leagueId, fresh)
    const skip = new Set((existing || []).map((e) => e.manager_id))
    const toInsert = rows.filter((r) => !skip.has(r.manager_id))
    if (!toInsert.length) throw new ApiError(409, '這些人都已經邀請過了')
    // 邀請會先占席位：成員 + 已在邀請中的人 + 這次新邀請的人，不能超過隊伍數上限
    const r = roomFor(joinable)
    if (toInsert.length > r.room) throw new ApiError(400, fullMessage(r, toInsert.length))
    const { error } = await repo.insertInvites(toInsert)
    if (error) throw writeFail(error, '邀請失敗')
    return { invited: toInsert.length }
  }
  throw new ApiError(400, '不支援的動作')
}

// ───────────── 成員：退出／移除、暱稱、角色 ─────────────
// 自己退出，或由管理員／共同管理員移除。actorId：呼叫者（route 已確認是聯盟成員或網站管理員）；actorRole：呼叫者在聯盟裡的角色
// 移除別人要是管理員／共同管理員（訊息與 requireLeagueRole 相同）；自己退出不看角色
export async function removeMember(leagueId, managerId, { actorId, actorRole: callerRole }) {
  const removingOther = String(managerId) !== actorId
  if (removingOther && !LEAGUE_ADMIN_ROLES.includes(callerRole)) throw new ApiError(403, '只有聯盟的管理員或共同管理員可以執行這個操作')
  const actorRole = removingOther ? callerRole : null
  // #468、#474：移出別人與自己退出都只能在選秀前（畫面也只在選秀前顯示移出鈕與退出鈕）。查不到狀態就擋，不要誤放行
  {
    const { data: leagueStatus, error: statusError } = await repo.findLeagueStatus(leagueId)
    if (statusError) {
      console.error('Error fetching league status:', statusError)
      throw new ApiError(500, '移除聯盟成員失敗')
    }
    const block = memberRemovalBlock({ removingOther, leagueStatus })
    if (block) throw new ApiError(block.status, block.error)
  }
  const { data: finalizedStatus, error: finalizedError } = await repo.findFinalized(leagueId)
  if (!finalizedError && finalizedStatus) throw new ApiError(403, '聯盟已鎖定隊伍名單，無法退出，請先請管理員解除鎖定')

  const { data: member, error: memberError } = await repo.findMember(leagueId, managerId, 'role')
  if (memberError) {
    console.error('Error fetching member:', memberError)
    throw new ApiError(404, '找不到這位成員')
  }
  // 副管理員不能移除另一位副管理員（只有管理員可以；自己退出不受限，#180）
  if (actorRole && member.role === 'Co-Commissioner' && actorRole !== 'Commissioner') throw new ApiError(403, '只有管理員可以移除共同管理員')
  // 管理員不能退出（要結束請刪除整個聯盟）
  if (member.role === 'Commissioner') throw new ApiError(403, '管理員不能退出聯盟，如要結束請刪除整個聯盟')

  // 在「鎖定隊伍名單」與「加入聯盟」共用的聯盟鎖內，重新確認未鎖定、不是主委再刪除（#209）。以資料庫函式為準。
  const { data: removed, error: deleteError } = await repo.removeMemberRpc(leagueId, managerId)
  if (deleteError) {
    console.error('Error deleting member:', deleteError)
    throw new ApiError(500, '移除聯盟成員失敗')
  }
  if (!removed?.ok) throw new ApiError(removed?.status || 500, removed?.error || '移除聯盟成員失敗')
  return { message: '已退出聯盟' }
}

export async function updateNickname(leagueId, managerId, nickname) {
  if (!leagueId || !managerId) throw new ApiError(400, '缺少聯盟編號或玩家編號')
  if (!nickname || nickname.trim() === '') throw new ApiError(400, '暱稱不能空白')
  if (nickname.length > 50) throw new ApiError(400, '暱稱不能超過 50 個字')
  const { data: member, error: memberError } = await repo.findMember(leagueId, managerId, 'nickname')
  if (memberError || !member) {
    console.error('Error fetching member:', memberError)
    throw new ApiError(404, '這個聯盟裡沒有這位成員')
  }
  const { error } = await repo.updateMemberNickname(leagueId, managerId, nickname.trim())
  if (error) {
    console.error('Error updating nickname:', error)
    throw new ApiError(500, '更新暱稱失敗')
  }
  return { message: '暱稱已更新', nickname: nickname.trim() }
}

const ROLES = ['member', 'Co-Commissioner', 'Commissioner']

// 輸入驗證（route 的 access: 'leagueAdmin' 已確認呼叫者是管理員／共同管理員）
export function assertRoleChangeInput(leagueId, managerId, role) {
  if (!leagueId || !managerId) throw new ApiError(400, '缺少聯盟編號或玩家編號')
  if (!role || !ROLES.includes(role)) throw new ApiError(400, '無效的角色，必須是 member、Co-Commissioner 或 Commissioner')
}

// currentRole：呼叫者在聯盟裡的角色（route 已確認是管理員／共同管理員）
export async function changeMemberRole(leagueId, { currentUserId, currentRole, managerId, role }) {
  if (currentUserId === managerId) throw new ApiError(403, '不能修改自己的角色')
  const { data: target, error: targetError } = await repo.findMember(leagueId, managerId, 'role')
  if (targetError || !target) {
    console.error('Error fetching target member:', targetError)
    throw new ApiError(404, '這個聯盟裡沒有你要操作的成員')
  }
  if (target.role === 'Commissioner') throw new ApiError(403, '不能變更管理員的角色')
  // 副管理員之間不能互相調整：只有管理員（Commissioner）能動副管理員（#180）
  if (target.role === 'Co-Commissioner' && currentRole !== 'Commissioner') throw new ApiError(403, '只有管理員可以調整共同管理員的角色')
  // 每個聯盟只能有一位管理員
  if (role === 'Commissioner') throw new ApiError(403, '無法指定為管理員：每個聯盟只能有一位管理員')
  const { error } = await repo.updateMemberRole(leagueId, managerId, role)
  if (error) {
    console.error('Error updating role:', error)
    throw new ApiError(500, '更新角色失敗')
  }
  return { message: '角色已更新', role }
}

// ───────────── 續開資訊／建立聯盟額度 ─────────────
// full：另外附上 settings、categoryWeights、members（續開表單預填）；不能續開時 full 回錯誤、非 full 回 can_renew: false
export async function getRenewInfo(leagueId, { isSiteAdmin, full }) {
  const check = await checkRenewable(leagueId, { isSiteAdmin })
  if (!check.ok) {
    if (full) throw new ApiError(check.status, check.error, { reason: check.reason, renewed_to: check.renewed_to || null })
    return { can_renew: false, reason: check.reason, renewed_to: check.renewed_to || null }
  }
  if (!full) return { can_renew: true }
  const source = await loadRenewSource(leagueId)
  if (source.error) throw new ApiError(500, source.error)
  return { can_renew: true, ...source }
}

export async function getCreateLeagueQuota(userId, withHistory) {
  const { balance, error } = await getQuotaBalance(userId)
  if (error) {
    console.error('[create_league_quota] 查詢額度失敗:', error.message)
    throw new ApiError(500, '讀取額度失敗')
  }
  const history = withHistory ? (await getQuotaHistory(userId)).history : undefined
  return { quota: Math.max(balance, 0), history }
}

// ───────────── 玩家參與的聯盟 ─────────────
// 首頁／側欄「我的聯盟」（含戰績與本週對戰）
export async function listMyLeagues(userId) {
  try {
    return { leagues: await repo.loadManagerLeagues(userId) }
  } catch (error) {
    console.error('Server error:', error)
    throw new ApiError(500, '伺服器發生錯誤')
  }
}

const EMPTY_HISTORY_SUMMARY = { leagues: 0, active: 0, finished: 0, wins: 0, losses: 0, ties: 0, champion: 0, top3: 0 }

// 某位玩家參與的聯盟與成績（聯盟首頁、後台點玩家名字時用）。
//   · 一般玩家只能查「跟自己同在一個聯盟」的玩家，或是自己管理的聯盟裡邀請中／申請中的人（網站管理員不受限），避免被拿來逐一探查帳號。
//   · 全部聯盟都會列出並計入總成績；但只有「目前所在的聯盟」（currentLeague）會顯示名稱、隊名、身分，其他聯盟一律遮成 ＊（masked: true），其餘欄位照常。
//   · reveal：後台要看全部（只有網站管理員有效）。
//   · 勝負和來自 v_league_standings（例行賽累計）；已結束聯盟的名次優先用 league_final_standings（最終名次），沒有就用戰績排名。
// 呼叫端（route）已確認登入與 managerId 格式，並查好 isSiteAdmin。
export async function getManagerLeagueHistory(managerId, { userId, isSiteAdmin: siteAdmin, currentLeague = '', reveal: wantReveal = false }) {
  const { data: mgr } = await repo.findManagerBasic(managerId)
  if (!mgr) throw new ApiError(404, '找不到這位玩家')

  const { data: memberships, error: mErr } = await repo.listMembershipsOf(managerId)
  if (mErr) throw new ApiError(500, '讀取參與的聯盟失敗')
  const { data: mine } = siteAdmin ? { data: null } : await repo.listMyLeagueIds(userId)
  const myLeagues = new Set((mine || []).map((r) => r.league_id))
  if (!siteAdmin && !(memberships || []).some((m) => myLeagues.has(m.league_id))) {
    // 例外：對方是我管理的聯盟裡「邀請中」或「申請加入中」的人（管理員要判斷要不要收他）
    const { data: myAdmin } = await repo.listMyAdminLeagueIds(userId)
    const adminIds = (myAdmin || []).map((r) => r.league_id)
    let related = false
    if (adminIds.length) {
      const [inv, req] = await Promise.all([repo.findPendingInviteIn(managerId, adminIds), repo.findPendingJoinRequestIn(managerId, adminIds)])
      related = Boolean(inv.data?.length || req.data?.length)
    }
    if (!related) throw new ApiError(403, '只能查看和你同一個聯盟的玩家')
  }
  const visible = memberships || []
  const ids = visible.map((m) => m.league_id)
  const reveal = siteAdmin && wantReveal
  const isMasked = (leagueId) => !reveal && leagueId !== currentLeague
  if (ids.length === 0) {
    return { manager: mgr, leagues: [], by_scoring: [], summary: { ...EMPTY_HISTORY_SUMMARY } }
  }

  const [settingsRes, statusRes, standRes, finalRes, schedRes] = await Promise.all([
    repo.listLeagueSettingsBrief(ids),
    repo.listLeagueStatuses(ids),
    repo.listStandingsOf(managerId, ids),
    repo.listFinalStandingsOf(managerId, ids),
    repo.listScheduleStarts(ids),
  ])
  const by = (rows, key = 'league_id') => Object.fromEntries((rows || []).map((r) => [r[key], r]))
  const settings = by(settingsRes.data), status = by(statusRes.data), stand = by(standRes.data), final = by(finalRes.data)
  const firstStart = {}
  for (const s of schedRes.data || []) if (!firstStart[s.league_id] && s.week_start) firstStart[s.league_id] = String(s.week_start).slice(0, 4)

  const leagues = visible.map((m) => {
    const st = status[m.league_id]?.status || 'unknown'
    // 還沒開打（選秀前／選秀中）的聯盟沒有戰績，不顯示 0-0-0 與假的第 1 名
    const started = !['pre-draft', 'drafting now', 'unknown'].includes(st)
    const sd = started ? stand[m.league_id] : undefined
    const fin = final[m.league_id]
    const finished = st === 'finished'
    const finalRank = fin?.rank != null ? Number(fin.rank) : (finished && sd?.rank != null ? Number(sd.rank) : null)
    const masked = isMasked(m.league_id)
    return {
      league_id: masked ? null : m.league_id,
      masked,
      league_name: masked ? '＊＊＊＊' : (settings[m.league_id]?.league_name || '（已刪除的聯盟）'),
      season: firstStart[m.league_id] || null,
      status: st,
      scoring_type: settings[m.league_id]?.scoring_type || null,
      max_teams: settings[m.league_id]?.max_teams ?? null,
      team_name: masked ? '＊＊＊' : (m.nickname || null),
      joined_at: m.joined_at,
      wins: sd ? Number(sd.wins) || 0 : null,
      losses: sd ? Number(sd.losses) || 0 : null,
      ties: sd ? Number(sd.ties) || 0 : null,
      rank: sd?.rank != null ? Number(sd.rank) : null,
      final_rank: finalRank,
    }
  }).sort((a, b) => String(b.season || '').localeCompare(String(a.season || '')) || String(b.joined_at || '').localeCompare(String(a.joined_at || '')))

  const sum = (k) => leagues.reduce((n, l) => n + (l[k] || 0), 0)
  const summary = {
    leagues: leagues.length,
    active: leagues.filter((l) => l.status !== 'finished').length,
    finished: leagues.filter((l) => l.status === 'finished').length,
    wins: sum('wins'), losses: sum('losses'), ties: sum('ties'),
    champion: leagues.filter((l) => l.final_rank === 1).length,
    top3: leagues.filter((l) => l.final_rank && l.final_rank <= 3).length,
  }
  // 不同計分方式的勝負意義不同（週勝負／單項類別勝負／積分），不能直接相加，所以依計分方式分開統計
  const byType = {}
  for (const l of leagues) {
    const k = l.scoring_type || 'unknown'
    const t = (byType[k] ||= { scoring_type: k, leagues: 0, played: 0, wins: 0, losses: 0, ties: 0, champion: 0 })
    t.leagues += 1
    if (l.wins != null) { t.played += 1; t.wins += l.wins; t.losses += l.losses; t.ties += l.ties }
    if (l.final_rank === 1) t.champion += 1
  }
  return { manager: mgr, leagues, summary, by_scoring: Object.values(byType).sort((a, b) => b.leagues - a.leagues) }
}

// ───────────── 移轉隊伍（換經理人）─────────────
// 把原經理人在這個聯盟的隊伍整個交給新經理人。所有檢查（原玩家是成員且不是管理員、新玩家存在且還不是成員、新玩家在各表沒有資料）
// 與所有寫入都在資料庫函式 transfer_league_manager 的同一個交易內；誰能做（角色規則）由呼叫端先檢查。
// 失敗時丟 ApiError（函式回的狀態碼與訊息，衝突的表放在 conflictedTables）；資料庫連線錯誤原樣丟出。
export async function transferLeagueManager(leagueId, oldManagerId, newManagerId) {
  await assertTransferAllowed(leagueId)
  const { data: result, error } = await repo.transferLeagueManagerRpc(leagueId, oldManagerId, newManagerId)
  if (error) throw error
  if (!result?.ok) {
    throw new ApiError(result?.status || 500, result?.error || '移轉失敗', result?.conflictedTables ? { conflictedTables: result.conflictedTables } : undefined)
  }
  return { updatedTables: result.updated_tables }
}

// ───────────── 接手隊伍請求（#175）─────────────
// 聯盟管理員不能再直接把隊伍塞給別人：先送出請求，對方登入後在 /transfer/<請求編號> 接受，移轉才發生。
// 接受時的檢查與寫入都在資料庫函式 accept_league_transfer_request（同一個交易內呼叫 transfer_league_manager）。
export const TRANSFER_REQUEST_DAYS = 7

// 選秀進行中不能移轉（#477）。送出請求、接受請求、網站管理員直接移轉三個入口共用；查不到狀態也擋，查詢出錯回 500、不寫入。
// 回傳聯盟狀態字串；被擋時丟 ApiError（接受端用接手者看得懂的訊息）。
async function loadTransferBlock(leagueId, { forRecipient = false } = {}) {
  const { data: leagueStatus, error } = await repo.findLeagueStatus(leagueId)
  if (error) {
    console.error('[transfer] 讀取聯盟狀態失敗:', error)
    throw new ApiError(500, '讀取聯盟狀態失敗，請稍後再試')
  }
  return transferBlock({ leagueStatus, forRecipient })
}
async function assertTransferAllowed(leagueId, opts) {
  const block = await loadTransferBlock(leagueId, opts)
  if (block) throw new ApiError(block.status, block.error)
}
/** 預覽／畫面用：這個聯盟現在能不能移轉？→ { can_transfer, blocked_reason } */
export async function getTransferAvailability(leagueId) {
  const block = await loadTransferBlock(leagueId)
  return { can_transfer: !block, blocked_reason: block?.error || null }
}
const TRANSFER_SQL_HINT = '接手隊伍請求的資料表還沒建立：請網站管理員先在 Supabase 執行 20270155_league_transfer_requests.sql'
const TRANSFER_NOT_FOUND = '找不到這個移轉請求（可能不是給你的）'
const transferLink = (id) => `/transfer/${id}`
const isExpired = (r, now = Date.now()) => r.status === 'pending' && r.expires_at && new Date(r.expires_at).getTime() <= now
const missingTransferSchema = (error) => isMissingSchema(error) || error?.code === '42883' || /accept_league_transfer_request|league_transfer_requests/.test(String(error?.message || ''))

async function quietNotify(payload) {
  try {
    const { error } = await notify(payload)
    if (error) console.error('[transfer] 通知失敗:', error)
    return !error
  } catch (e) {
    console.error('[transfer] 通知失敗:', e)
    return false
  }
}

// 用註冊信箱或使用者 ID 找要接手的玩家；找不到丟 404
export async function findTransferTarget(identifier) {
  const found = await findManagerByIdentifier(identifier)
  if (found.error) throw new ApiError(404, found.error)
  return found.manager
}

// 名稱：隊伍暱稱（還在聯盟的話）、各人的帳號名稱
async function transferNames(leagueId, rows) {
  const ids = [...new Set(rows.flatMap((r) => [r.old_manager_id, r.new_manager_id, r.requested_by]).filter(Boolean))]
  const [{ data: managers }, { data: members }, { data: league }] = await Promise.all([
    ids.length ? repo.listManagerNames(ids) : { data: [] },
    repo.listMembersWithNickname(leagueId),
    repo.findLeagueName(leagueId),
  ])
  const nameOf = Object.fromEntries((managers || []).map((m) => [m.manager_id, m.name]))
  const nickOf = Object.fromEntries((members || []).map((m) => [m.manager_id, m.nickname]))
  return {
    leagueName: league?.league_name || '聯盟',
    name: (id) => nameOf[id] || '—',
    team: (id) => nickOf[id] || nameOf[id] || '—',
  }
}

/** 這個聯盟還在等對方回覆的請求（過期的順手標成 expired，不列出）。資料表還沒建時回 unavailable。 */
export async function listTransferRequests(leagueId) {
  const { data, error } = await repo.listPendingTransferRequests(leagueId)
  if (error) {
    if (missingTransferSchema(error)) return { requests: [], unavailable: true }
    throw error
  }
  const now = Date.now()
  const expired = (data || []).filter((r) => isExpired(r, now))
  await Promise.all(expired.map((r) => repo.closeTransferRequest(r.id, 'expired')))
  const live = (data || []).filter((r) => !isExpired(r, now))
  if (!live.length) return { requests: [] }
  const names = await transferNames(leagueId, live)
  return {
    requests: live.map((r) => ({
      id: r.id,
      old_manager_id: r.old_manager_id,
      old_manager_name: names.name(r.old_manager_id),
      team_name: names.team(r.old_manager_id),
      new_manager_id: r.new_manager_id,
      new_manager_name: names.name(r.new_manager_id),
      requested_by_name: names.name(r.requested_by),
      created_at: r.created_at,
      expires_at: r.expires_at,
      link: transferLink(r.id),
    })),
  }
}

/**
 * 送出接手請求（呼叫端已確認：送出的人是聯盟管理員／網站管理員、原成員可以被移轉、新玩家存在且還不是成員）。
 * 同一支隊伍原本在等的請求會改成「已取消」；新玩家已經在等另一支隊伍的請求時擋下。
 * 新玩家會收到站內通知；回傳的 link 也可以讓管理員自己傳給對方。
 */
export async function createTransferRequest(leagueId, { oldManagerId, newManagerId, requestedBy }) {
  await assertTransferAllowed(leagueId)
  const { data: pending, error: listError } = await repo.listPendingTransferRequests(leagueId)
  if (listError) throw missingTransferSchema(listError) ? new ApiError(503, TRANSFER_SQL_HINT) : listError
  const now = Date.now()
  const busy = (pending || []).find((r) => r.new_manager_id === newManagerId && r.old_manager_id !== oldManagerId && !isExpired(r, now))
  if (busy) throw new ApiError(409, '這位玩家已經有一筆接手其他隊伍的請求還沒回覆，請先取消那一筆再送出')

  const { data: replaced, error: closeError } = await repo.closePendingTransferRequestsOfTeam(leagueId, oldManagerId, 'cancelled')
  if (closeError) throw closeError

  const id = globalThis.crypto.randomUUID()
  const expiresAt = new Date(now + TRANSFER_REQUEST_DAYS * 24 * 3600 * 1000).toISOString()
  const { error } = await repo.insertTransferRequest({ id, league_id: leagueId, old_manager_id: oldManagerId, new_manager_id: newManagerId, requested_by: requestedBy, status: 'pending', expires_at: expiresAt })
  if (error) {
    if (missingTransferSchema(error)) throw new ApiError(503, TRANSFER_SQL_HINT)
    if (error.code === '23505') throw new ApiError(409, '這支隊伍或這位玩家剛好已經有一筆等待中的請求，請重新整理後再試')
    throw new ApiError(500, friendlyError(error, '送出請求失敗'))
  }

  const names = await transferNames(leagueId, [{ old_manager_id: oldManagerId, new_manager_id: newManagerId, requested_by: requestedBy }])
  const notified = await quietNotify({
    managerId: newManagerId, leagueId, kind: 'league',
    title: `「${names.leagueName}」想請你接手一支隊伍`,
    body: `${names.name(requestedBy)} 想把「${names.team(oldManagerId)}」交給你管理，點進去決定要不要接手（${TRANSFER_REQUEST_DAYS} 天內有效）`,
    link: transferLink(id), dedupe: `transfer:${id}`,
  })
  return { request_id: id, link: transferLink(id), expires_at: expiresAt, replaced: (replaced || []).length, notified }
}

/** 管理員取消一筆還在等待的請求（必須是這個聯盟的） */
export async function cancelTransferRequest(leagueId, requestId) {
  if (!UUID_RE.test(String(requestId || ''))) throw new ApiError(400, '缺少請求編號')
  const { data: r, error } = await repo.findTransferRequest(requestId)
  if (error) throw missingTransferSchema(error) ? new ApiError(503, TRANSFER_SQL_HINT) : error
  if (!r || r.league_id !== leagueId) throw new ApiError(404, '找不到這個移轉請求')
  const { data, error: closeError } = await repo.closeTransferRequest(r.id, 'cancelled')
  if (closeError) throw closeError
  if (!data?.length) throw new ApiError(409, '這個移轉請求已經處理過了（對方可能已接受或婉拒）')
  await repo.deleteUnreadNotificationByDedupe(r.new_manager_id, `transfer:${r.id}`)
  return { cancelled: true }
}

/** 網站管理員直接移轉後，把這支隊伍還在等的請求都取消（失敗只記 log，移轉已經完成） */
export async function cancelTeamTransferRequests(leagueId, oldManagerId) {
  const { error } = await repo.closePendingTransferRequestsOfTeam(leagueId, oldManagerId, 'cancelled')
  if (error && !missingTransferSchema(error)) console.error('[transfer] 取消等待中的請求失敗:', error)
}

// 只有請求的對象看得到；別人、不存在一律同一個 404
async function loadMyTransferRequest(requestId, userId) {
  if (!UUID_RE.test(String(requestId || ''))) throw new ApiError(404, TRANSFER_NOT_FOUND)
  const { data: r, error } = await repo.findTransferRequest(requestId)
  if (error) throw missingTransferSchema(error) ? new ApiError(404, TRANSFER_NOT_FOUND) : error
  if (!r || r.new_manager_id !== userId) throw new ApiError(404, TRANSFER_NOT_FOUND)
  if (isExpired(r)) {
    await repo.closeTransferRequest(r.id, 'expired')
    return { ...r, status: 'expired' }
  }
  return r
}

/** 接手請求頁（被請求的人）：請求狀態、聯盟、隊伍、誰送出的 */
export async function getMyTransferRequest(requestId, userId) {
  const r = await loadMyTransferRequest(requestId, userId)
  const names = await transferNames(r.league_id, [r])
  // 還在等待的請求才需要知道現在能不能接受（選秀進行中不能接手，#477）；查不到狀態時不擋畫面，按下接受時伺服器會再檢查
  let acceptBlockedReason = null
  if (r.status === 'pending') {
    try {
      const { data: leagueStatus, error: statusError } = await repo.findLeagueStatus(r.league_id)
      if (!statusError) acceptBlockedReason = transferBlock({ leagueStatus, forRecipient: true, strict: false })?.error || null
    } catch (e) { console.error('[transfer] 讀取聯盟狀態失敗:', e) }
  }
  return {
    request: { id: r.id, status: r.status, created_at: r.created_at, expires_at: r.expires_at, responded_at: r.responded_at ?? null, failure_reason: r.failure_reason || null },
    league: { league_id: r.league_id, league_name: names.leagueName },
    team_name: names.team(r.old_manager_id),
    old_manager_name: names.name(r.old_manager_id),
    requester_name: names.name(r.requested_by),
    accept_blocked_reason: acceptBlockedReason,
  }
}

const TRANSFER_DONE_TEXT = {
  accepted: '你已經接手這支隊伍了',
  declined: '你已經婉拒這個請求了',
  cancelled: '這個請求已被聯盟管理員取消',
  expired: '這個請求已經過期，請聯盟管理員重新送出',
  failed: '這個請求已經無法完成，請聯絡聯盟管理員',
}

/** 被請求的人回覆：accept（在資料庫的同一個交易內移轉）或 decline。結果通知送出請求的管理員（接受時也通知原成員）。 */
export async function respondToMyTransferRequest(requestId, userId, action) {
  if (!['accept', 'decline'].includes(action)) throw new ApiError(400, '不支援的動作')
  const r = await loadMyTransferRequest(requestId, userId)
  if (r.status !== 'pending') throw new ApiError(409, TRANSFER_DONE_TEXT[r.status] || '這個請求已經處理過了', { status: r.status })
  const names = await transferNames(r.league_id, [r]) // 移轉前先取名稱（接受後隊伍暱稱會換成新成員的名稱）
  const team = names.team(r.old_manager_id)
  const me = names.name(userId)
  const settingsLink = `/league/${r.league_id}/league_settings`

  if (action === 'decline') {
    const { data, error } = await repo.closeTransferRequest(r.id, 'declined')
    if (error) throw new ApiError(500, friendlyError(error, '婉拒失敗，請稍後再試'))
    if (!data?.length) throw new ApiError(409, '這個請求已經被處理過了')
    if (r.requested_by) {
      await quietNotify({ managerId: r.requested_by, leagueId: r.league_id, kind: 'league', title: `「${names.leagueName}」的接手請求被婉拒`, body: `${me} 婉拒接手「${team}」`, link: settingsLink, dedupe: `transfer-declined:${r.id}` })
    }
    return { declined: true }
  }

  // 請求可能在選秀前送出、選秀進行中才接受：接受時重新檢查聯盟狀態（#477）。婉拒不受影響。
  await assertTransferAllowed(r.league_id, { forRecipient: true })
  const { data: result, error } = await repo.acceptTransferRequestRpc(r.id, userId)
  if (error) throw missingTransferSchema(error) ? new ApiError(503, TRANSFER_SQL_HINT) : error
  if (!result?.ok) {
    throw new ApiError(result?.status || 500, result?.error || '移轉失敗', { status: result?.request_status, ...(result?.conflictedTables ? { conflictedTables: result.conflictedTables } : {}) })
  }
  await Promise.all([
    r.requested_by && quietNotify({ managerId: r.requested_by, leagueId: r.league_id, kind: 'league', title: `「${names.leagueName}」的隊伍已完成移轉`, body: `${me} 接手了「${team}」`, link: settingsLink, dedupe: `transfer-accepted:${r.id}` }),
    quietNotify({ managerId: r.old_manager_id, leagueId: r.league_id, kind: 'league', title: `你在「${names.leagueName}」的隊伍已移交`, body: `「${team}」已經交給 ${me} 管理`, link: null, dedupe: `transfer-handover:${r.id}` }),
  ])
  return { accepted: true, league_id: r.league_id }
}
