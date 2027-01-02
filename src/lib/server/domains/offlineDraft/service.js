import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { getActiveRosterLimit } from '@/lib/shared/rosterSlots'
import { buildDraftSequence, shuffle, normalizeDraftOrderType } from '@/lib/shared/draftSequence'
import { isUuid } from '@/lib/shared/queryInput'
import { offlineDraftFormatError } from '@/lib/shared/offlineDraftRules'
import { manualDraftHardStopDate, isPastManualDraftHardStop } from '@/lib/shared/manualDraftDeadline'
import { notify } from '@/lib/server/notify'
import * as repo from './repo'

// 手動登錄選秀（離線登錄，#503／#511；設計文件 docs/design/offline-draft.md 2.10、2.11）。
// 呼叫端（route）已經用 withApi 的 access 確認身分：讀取是聯盟成員，其餘是聯盟管理員／共同管理員。
// 所有檢查與寫入都在資料庫函式 offline_draft_*（20270180）的同一個交易、同一組鎖裡；這裡只整理輸入、轉錯誤、發通知。
// 網站端的規則（offlineDraftRules.js）給畫面即時標示用；伺服器以資料庫的結果為準，不在呼叫前重跑一次（少讀一次球員與成員）。

export const MANUAL_ENTRY = 'Manual Entry'
const ADMIN_ROLES = ['Commissioner', 'Co-Commissioner']
const dbFail = (error) => new ApiError(500, friendlyError(error))
// 資料表或函式還不存在（migration 20270179／20270180 還沒套用）
const isMissing = (e) => !!e && (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(e.code) || /does not exist|Could not find the (table|function)/i.test(e.message || ''))
const NOT_READY = '手動登錄還沒有開放（資料庫尚未更新），請稍後再試'

/** 資料庫函式的失敗回應 → ApiError（代碼、違規清單、最新草稿一起帶給畫面） */
function rpcFail(result, fallback) {
  const extra = {}
  if (result?.code) extra.code = result.code
  if (result?.violations) extra.violations = result.violations
  if (result && 'latest' in result) extra.latest = result.latest
  return new ApiError(result?.status || 500, result?.error || fallback, Object.keys(extra).length ? extra : undefined)
}

/** 這個聯盟現在有沒有登錄草稿列（草稿或已送出）。資料表還不存在時回 false。給設定鎖定用。 */
export async function hasOfflineDraft(leagueId) {
  const { data, error } = await repo.findDraftRow(leagueId)
  if (error) {
    if (isMissing(error)) return false
    throw dbFail(error)
  }
  return Boolean(data)
}

/**
 * 讀取登錄狀態。所有成員都看得到狀態、期限、每隊人數與完成幾隊；管理員另外拿到 draftId、revision 與完整內容（決定 5.5）。
 *   auth：withApi 的 { userId, role, isSiteAdmin }
 */
export async function getOfflineDraft(leagueId, { userId, role, isSiteAdmin = false } = {}) {
  const [settingsRes, statusRes, membersRes] = await Promise.all([repo.findSettings(leagueId), repo.findStatus(leagueId), repo.listMembers(leagueId)])
  if (settingsRes.error) throw dbFail(settingsRes.error)
  if (!settingsRes.data) throw new ApiError(404, '找不到這個聯盟')
  if (membersRes.error) throw dbFail(membersRes.error)
  const s = settingsRes.data
  const isAdmin = ADMIN_ROLES.includes(role) || isSiteAdmin
  const members = (membersRes.data || []).map((m) => ({ managerId: m.manager_id, nickname: m.nickname }))
  const deadline = s.manual_draft_deadline || null
  const base = {
    draftType: s.draft_type || null,
    leagueStatus: statusRes.data?.status || null,
    deadline,
    overdue: Boolean(deadline) && new Date(deadline).getTime() < Date.now(),
    hardStopDate: manualDraftHardStopDate(s.start_scoring_on),
    pastHardStop: isPastManualDraftHardStop(s.start_scoring_on),
    rounds: getActiveRosterLimit(s.roster_positions || {}),
    foreignerActiveLimit: s.foreigner_active_limit ?? null,
    foreignerOnTeamLimit: s.foreigner_on_team_limit ?? null,
    draftOrderType: s.draft_order_type || 'snake',
    orderDecided: Boolean(s.draft_order_decided_at),
    totalTeams: members.length,
    isAdmin,
  }
  if (s.draft_type !== MANUAL_ENTRY) return { ...base, state: 'none' }

  const { data: row, error } = await repo.findDraftRow(leagueId)
  if (error) {
    if (isMissing(error)) return { ...base, state: 'none', unavailable: true }
    throw dbFail(error)
  }
  if (!row) return { ...base, state: 'none' }

  const { data: entryRows, error: entryError } = await repo.listEntries(row.draft_id)
  if (entryError) throw dbFail(entryError)
  const entries = (entryRows || []).map((e) => ({ managerId: e.manager_id, slot: e.slot, playerId: e.player_id }))
  const counts = new Map(members.map((m) => [m.managerId, 0]))
  for (const e of entries) if (counts.has(e.managerId)) counts.set(e.managerId, counts.get(e.managerId) + 1)
  const completedTeams = [...counts.values()].filter((n) => n === row.rounds).length
  const out = {
    ...base,
    rounds: row.rounds,
    state: row.state,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
    completedTeams,
  }
  // 逐輪顯示的籤表：登錄中只給管理員（決定 5.5：成員只看狀態）；已送出的選秀結果所有成員都看得到（與選秀紀錄頁相同）
  const withPicks = async (o, { submitted }) => {
    const { picks, players } = await loadPicks(leagueId, members, { withPlayers: submitted })
    return submitted ? { ...o, picks, players } : { ...o, picks }
  }
  if (!isAdmin) return row.state === 'submitted' ? withPicks(out, { submitted: true }) : out
  const adminOut = { ...out, draftId: row.draft_id, revision: row.revision, entries, teams: members.map((m) => ({ ...m, count: counts.get(m.managerId) })) }
  return withPicks(adminOut, { submitted: row.state === 'submitted' })
}

/**
 * 籤表 → [{ pickNumber, round, managerId, nickname, playerId? }]（依 pick_number）。已送出時另附 players：{ [playerId]: { name, team, identity } }（只含被選走的球員）。
 * 只讀 draft_picks 與 player_list 的固定欄位，不回傳其他資料。
 */
async function loadPicks(leagueId, members, { withPlayers }) {
  const { data, error } = await repo.listPicks(leagueId)
  if (error) throw dbFail(error)
  const names = new Map(members.map((m) => [m.managerId, m.nickname]))
  const picks = (data || []).map((r) => {
    const pick = { pickNumber: r.pick_number, round: r.round_number, managerId: r.manager_id, nickname: names.get(r.manager_id) ?? '未知玩家' }
    if (withPlayers && r.player_id) pick.playerId = r.player_id
    return pick
  })
  if (!withPlayers) return { picks, players: {} }
  const ids = [...new Set(picks.map((p) => p.playerId).filter(Boolean))]
  const players = {}
  for (let i = 0; i < ids.length; i += 100) {
    const { data: rows, error: pErr } = await repo.listPlayersByIds(ids.slice(i, i + 100))
    if (pErr) throw dbFail(pErr)
    for (const p of rows || []) players[p.player_id] = { name: p.name, team: p.team || null, identity: p.identity || null }
  }
  return { picks, players }
}

async function notifyMany(recipients, payload, tag) {
  let sent = 0
  for (const managerId of recipients) {
    try {
      const { error } = await notify({ ...payload, managerId })
      if (error) console.error(`[offline-draft:${tag}] 通知失敗:`, error)
      else sent += 1
    } catch (e) {
      console.error(`[offline-draft:${tag}] 通知失敗:`, e)
    }
  }
  return sent
}

async function leagueTitle(leagueId) {
  const { data } = await repo.findLeagueName(leagueId)
  return data?.league_name || '聯盟'
}

/**
 * 開始登錄。第 1 輪順序隨機（與「產生選秀順序」同一套，決定 5.4）；「順序」由網站算好整份序列，其他順位方式不送（與 initDraft 相同）。
 * 輪數由資料庫依名單配置重算，與這裡算的不一樣就回 409（設定剛剛有變更）。成功後通知全體成員（除了操作的人，決定 5.15）。
 */
export async function startOfflineDraft(leagueId, actorId) {
  const [settingsRes, membersRes] = await Promise.all([repo.findSettings(leagueId), repo.listMembers(leagueId)])
  if (settingsRes.error) throw dbFail(settingsRes.error)
  if (!settingsRes.data) throw new ApiError(404, '找不到這個聯盟')
  if (membersRes.error) throw dbFail(membersRes.error)
  const settings = settingsRes.data
  if (settings.draft_type !== MANUAL_ENTRY) throw new ApiError(409, '這個聯盟不是手動登錄', { code: 'NOT_MANUAL_ENTRY' })
  // 已過硬停止（開始計分日前 1 天起不能送出，offline_draft_submit 也會拒絕）：現在開始登錄只會鎖住隊伍名單與規則卻送不出去，所以不讓開始
  if (isPastManualDraftHardStop(settings.start_scoring_on)) throw new ApiError(409, '開始計分日前 1 天起不能再開始登錄，請聯絡網站管理員', { code: 'HARD_STOP' })
  const members = membersRes.data || []
  if (members.length === 0) throw new ApiError(400, '沒有找到成員')

  const order = shuffle(members).map((m) => m.manager_id)
  const rounds = getActiveRosterLimit(settings.roster_positions || {})
  const orderType = normalizeDraftOrderType(settings.draft_order_type)
  const sequence = orderType === 'linear' ? buildDraftSequence({ type: orderType, managerOrder: order, rounds }) : null
  const { data: result, error } = await repo.startRpc(leagueId, actorId, order, sequence)
  if (error) throw isMissing(error) ? new ApiError(503, NOT_READY) : error
  if (!result?.ok) throw rpcFail(result, '開始登錄失敗')

  const title = await leagueTitle(leagueId)
  const notified = await notifyMany(members.map((m) => m.manager_id).filter((id) => id !== actorId), {
    leagueId, kind: 'draft',
    title: `「${title}」開始登錄選秀結果`,
    body: '管理員開始登錄選秀結果，隊伍名單已鎖定',
    link: `/league/${leagueId}/draft`, dedupe: `offline-start:${leagueId}:${result.draftId}`,
  }, 'start')
  return { message: '已開始登錄', draftId: result.draftId, revision: result.revision, rounds: result.rounds, notified }
}

function parseDraftRef({ draftId, revision } = {}) {
  if (!isUuid(draftId)) throw new ApiError(400, '缺少草稿編號')
  if (!Number.isInteger(revision) || revision < 1) throw new ApiError(400, '缺少草稿版本')
  return { draftId, revision }
}

/** 儲存草稿（整份取代）。有任何違規就整份拒絕，回 422 與全部違規；版本衝突回 409 與最新內容。不通知（設計文件 2.10）。 */
export async function saveOfflineDraft(leagueId, actorId, body = {}) {
  const { draftId, revision } = parseDraftRef(body)
  const formatError = offlineDraftFormatError(body.entries)
  if (formatError) throw new ApiError(400, formatError, { code: 'BAD_ENTRIES' })
  const { data: result, error } = await repo.saveRpc(leagueId, actorId, draftId, revision, body.entries)
  if (error) throw isMissing(error) ? new ApiError(503, NOT_READY) : error
  if (!result?.ok) throw rpcFail(result, '儲存草稿失敗')
  return { message: '草稿已儲存', draftId: result.draftId, revision: result.revision, savedAt: result.savedAt }
}

/** 送出。成功時選秀同時完成；通知全體成員（除了操作的人），連到陣容頁。 */
export async function submitOfflineDraft(leagueId, actorId, body = {}) {
  const { draftId, revision } = parseDraftRef(body)
  const { data: result, error } = await repo.submitRpc(leagueId, actorId, draftId, revision)
  if (error) throw isMissing(error) ? new ApiError(503, NOT_READY) : error
  if (!result?.ok) throw rpcFail(result, '送出失敗')

  const { data: members } = await repo.listMembers(leagueId)
  const title = await leagueTitle(leagueId)
  const notified = await notifyMany((members || []).map((m) => m.manager_id).filter((id) => id !== actorId), {
    leagueId, kind: 'draft',
    title: `「${title}」選秀結果已登錄完成`,
    body: '選秀結果已登錄完成，請到陣容頁確認你的球員',
    link: `/league/${leagueId}/roster`, dedupe: `offline-submit:${leagueId}:${draftId}`,
  }, 'submit')
  return { message: '選秀結果已送出', picks: result.picks, notified }
}

/** 放棄草稿（draftId 與 revision 都相同才放棄）。通知其他管理員與共同管理員。 */
export async function discardOfflineDraft(leagueId, actorId, body = {}) {
  const { draftId, revision } = parseDraftRef(body)
  const { data: result, error } = await repo.discardRpc(leagueId, actorId, draftId, revision)
  if (error) throw isMissing(error) ? new ApiError(503, NOT_READY) : error
  if (!result?.ok) throw rpcFail(result, '放棄草稿失敗')

  const { data: members } = await repo.listMembers(leagueId)
  const title = await leagueTitle(leagueId)
  const notified = await notifyMany((members || []).filter((m) => ADMIN_ROLES.includes(m.role) && m.manager_id !== actorId).map((m) => m.manager_id), {
    leagueId, kind: 'draft',
    title: `「${title}」登錄草稿已放棄`,
    body: '登錄草稿已放棄，隊伍名單可再次解除鎖定',
    link: `/league/${leagueId}/league_settings`, dedupe: `offline-discard:${leagueId}:${draftId}`,
  }, 'discard')
  return { message: '草稿已放棄', notified }
}
