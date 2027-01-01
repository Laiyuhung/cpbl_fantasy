import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { computeDraftLayout } from './autoLayout'
import { defaultPositionList } from '@/lib/server/playerPositions'
import { getActiveRosterLimit } from '@/lib/shared/rosterSlots'
import { draftPickDurationSeconds } from '@/lib/shared/draftConfig'
import { draftSlotDbError, SLOT_MINUTES, MIN_LEAD_HOURS, MAX_LEAGUES_PER_SLOT, leaguesInSlot, isDraftSlotMs } from '@/lib/shared/draftSlots'
import { taiwanDateTimeToUtc } from '@/lib/shared/taiwanDate'
import { DRAFT_RESET_STATUS, needsDraftReset } from '@/lib/shared/draftReset'
import { isUuid } from '@/lib/shared/queryInput'
import { buildDraftSequence, shuffle, normalizeDraftOrderType, sameOrder } from '@/lib/shared/draftSequence'
import { notify } from '@/lib/server/notify'
import * as repo from './repo'

// 選秀：順序、初始化、選人、陣容、待選清單、狀態。
// 呼叫端（route）已經確認身分與角色；錯誤丟 ApiError（訊息與狀態碼和原本的 route 相同）。

const MAX_QUEUE_ITEMS = 500
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const dbFail = (error) => new ApiError(500, friendlyError(error))

// ───────────── 選秀時程（建立／編輯聯盟時看的時間線）─────────────
// 選秀時段規則見 src/lib/shared/draftSlots.js：只能整點／半點，同一時段最多 2 個聯盟，沒有間隔限制。
const TIMELINE_DAYS = 7

export async function getDraftTimeline({ proposedTime, excludeLeagueId, now = Date.now() } = {}) {
  let schedule
  try {
    schedule = await repo.loadSchedule()
  } catch {
    throw new ApiError(500, '讀取選秀時程失敗')
  }
  return buildDraftTimeline(schedule, { proposedTime, excludeLeagueId, now })
}

// 純計算（方便測試）：schedule 是 loadDraftSchedule 的結果（依時間排序）
export function buildDraftTimeline(schedule, { proposedTime, excludeLeagueId, now = Date.now() } = {}) {
  // 這個時段已經有 2 個（其他）聯盟 → 衝突；時間不是整點／半點也算不合規
  let conflicts = []
  let invalidSlot = false
  if (proposedTime) {
    const proposedMs = new Date(proposedTime).getTime()
    if (Number.isFinite(proposedMs)) {
      if (!isDraftSlotMs(proposedMs)) invalidSlot = true
      const taken = leaguesInSlot(schedule, proposedMs, excludeLeagueId)
      if (taken.length >= MAX_LEAGUES_PER_SLOT) {
        conflicts = taken.map((l) => ({ league_id: l.league_id, league_name: l.league_name }))
      }
    }
  }

  // 接下來還有空位（不到 2 個聯盟）的整點／半點；最早是 48 小時後（見 draftSlots.js 的 MIN_LEAD_HOURS）
  const slotMs = SLOT_MINUTES * 60 * 1000
  const availableSlots = []
  for (let t = Math.ceil((now + MIN_LEAD_HOURS * 3600 * 1000) / slotMs) * slotMs, i = 0; i <= 96; t += slotMs, i++) {
    if (leaguesInSlot(schedule, t, excludeLeagueId).length < MAX_LEAGUES_PER_SLOT) {
      const d = new Date(t)
      availableSlots.push({ time: d.toISOString(), displayTime: d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }), hourOffset: MIN_LEAD_HOURS + i / 2 })
    }
  }

  // 時間線：同一個時段的第 1 個放 A 線、第 2 個放 B 線。
  // 只回傳「現在起未來 7 天內」的選秀（已過去或太遠的不需要畫在時間線上；衝突檢查上面仍用完整排程）
  const lineA = []
  const lineB = []
  const seen = new Map()
  const windowEnd = now + TIMELINE_DAYS * 24 * 3600 * 1000
  const upcoming = schedule.filter((l) => l.draft_ms >= now && l.draft_ms <= windowEnd)
  for (const l of upcoming) {
    const entry = { league_id: l.league_id, league_name: l.league_name, draft_time: l.draft_time, draft_start_ms: l.draft_ms, queue_number: l.queue_number }
    const n = seen.get(l.draft_ms) || 0
    seen.set(l.draft_ms, n + 1)
    ;(n === 0 ? lineA : lineB).push(entry)
  }

  return {
    slotMinutes: SLOT_MINUTES,
    maxLeaguesPerSlot: MAX_LEAGUES_PER_SLOT,
    timeline: { lineA, lineB },
    conflicts,
    invalidSlot,
    availableSlots: availableSlots.slice(0, 15),
    timelineDays: TIMELINE_DAYS,
    allLeaguesCount: upcoming.length,
    scheduledLeaguesCount: upcoming.length,
  }
}

// 所有選秀順位（含已選出的球員）與球員可守位置
export async function getDraftPicks(leagueId) {
  const { data: picks, error } = await repo.listPicksWithPlayers(leagueId)
  if (error) throw dbFail(error)
  const pickedIds = [...new Set((picks || []).map((p) => p.player_id).filter(Boolean))]
  const positions = await repo.positionMap(pickedIds)
  return { picks: picks || [], positions }
}

// ───────────── 選秀時間重設 ─────────────
// 目前的重置狀態：聯盟狀態、選秀時間（被重置後是 NULL）、最近一筆重置紀錄
async function getResetState(leagueId) {
  const { data, error: statusError } = await repo.findLeagueStatus(leagueId)
  if (statusError) return { error: statusError }
  const status = data?.status || null
  if (status !== DRAFT_RESET_STATUS) return { status, needsReset: false, resetRecord: null }
  const [settingsRes, resetRes] = await Promise.all([repo.findLiveDraftTime(leagueId), repo.latestResetRecord(leagueId)])
  if (settingsRes.error || resetRes.error) return { error: settingsRes.error || resetRes.error }
  const resetRecord = resetRes.data?.[0] || null
  return { status, resetRecord, needsReset: needsDraftReset({ status, liveDraftTime: settingsRes.data?.live_draft_time, hasResetRecord: Boolean(resetRecord) }) }
}

export async function getDraftResetState(leagueId) {
  const state = await getResetState(leagueId)
  if (state.error) throw dbFail(state.error)
  return { needsReset: state.needsReset, resetRecord: state.needsReset ? state.resetRecord : null }
}

// 重新設定選秀時間（被重置後）。呼叫者已確認是聯盟管理員／共同管理員。
export async function resetDraftTime(leagueId, newDraftTime) {
  const state = await getResetState(leagueId)
  if (state.error) throw dbFail(state.error)
  if (!state.needsReset) throw new ApiError(400, '這個聯盟目前沒有需要重新設定的選秀時間')
  if (!newDraftTime) throw new ApiError(400, '請提供新的選秀時間')

  // datetime-local（台灣時間）→ UTC ISO
  const [datePart, timePart] = newDraftTime.split('T')
  if (!datePart || !timePart) throw new ApiError(400, '日期時間格式錯誤')
  const d = taiwanDateTimeToUtc(datePart, timePart)
  if (isNaN(d.getTime())) throw new ApiError(400, '日期時間格式錯誤')

  // 選秀時段規則：只能整點／半點，同一時段最多 2 個聯盟（排除自己）
  const check = await repo.validateSlot(d.toISOString(), leagueId)
  if (!check.ok) throw new ApiError(check.status, check.error, { conflicts: check.conflicts })

  const { data: updated, error: updateError } = await repo.setDraftTimeIfUnset(leagueId, d.toISOString())
  if (updateError) {
    // 資料庫在寫入當下擋下的選秀時段（兩人同時搶同一個空位）
    const slotError = draftSlotDbError(updateError)
    if (slotError) throw new ApiError(slotError.status, slotError.error)
    throw dbFail(updateError)
  }
  if (!updated?.length) throw new ApiError(409, '選秀時間剛剛已經被設定，請重新整理頁面')

  const { error: deleteError } = await repo.deleteResetRecords(leagueId)
  if (deleteError) console.error('Failed to delete draft reset record:', deleteError)
  return { message: '選秀時間已更新', newDraftTime: d.toISOString() }
}

// ───────────── 初始化選秀／選人 ─────────────
const MANUAL_ENTRY = 'Manual Entry'
const MANUAL_ENTRY_INIT_MESSAGE = '手動登錄聯盟請用「開始登錄」，不能產生線上選秀順序'

/** 手動登錄聯盟沒有選秀室，也不需要待選清單（#503／#511，設計文件 2.5.1） */
async function assertNotManualEntry(leagueId) {
  const { data, error } = await repo.findDraftType(leagueId)
  if (error) throw dbFail(error)
  if (data?.draft_type === MANUAL_ENTRY) throw new ApiError(409, '手動登錄聯盟沒有線上選秀，不需要待選清單', { code: 'MANUAL_ENTRY_LEAGUE' })
}
// 呼叫者已確認是聯盟管理員／共同管理員（且帶了 managerId）
export async function initDraft(leagueId) {
  const { data: settings } = await repo.findInitSettings(leagueId)
  if (!settings) throw new ApiError(400, '找不到設定')
  // 手動登錄聯盟沒有線上選秀（#503／#511）；資料庫 draft_init 也會擋（20270178），這裡先給清楚的訊息
  if (settings.draft_type === MANUAL_ENTRY) throw new ApiError(409, MANUAL_ENTRY_INIT_MESSAGE, { code: 'MANUAL_ENTRY_LEAGUE' })

  const { count: pickCount } = await repo.countPicks(leagueId)
  if (pickCount > 0) throw new ApiError(400, '選秀順序已經產生過了', { code: 'DRAFT_EXISTS' })

  const { data: finalizedStatus } = await repo.findFinalized(leagueId)
  if (!finalizedStatus) throw new ApiError(400, '聯盟必須先鎖定隊伍名單，才能產生選秀順序')

  const { data: members, error: membersError } = await repo.listMembersByJoin(leagueId)
  if (membersError || !members || members.length === 0) throw new ApiError(400, '沒有找到成員')

  // 隨機選秀順序（第 1 輪的順位）；順位方式（S型／順序／盟主決定）決定其他輪怎麼排（#503、#511）
  const shuffled = shuffle(members)
  const order = shuffled.map((m) => m.manager_id)
  // NA 格不算選秀輪數
  const totalRounds = getActiveRosterLimit(settings.roster_positions || {})
  const orderType = normalizeDraftOrderType(settings.draft_order_type)
  // S型、盟主決定（盟主還沒排＝預設S型）：不送整份序列，資料庫用原本的S型公式（與 20270172 之前完全相同，migration 還沒套用也能用）；
  // 順序：由 buildDraftSequence 算好整份序列。產生順序時資料庫會把 draft_order_decided_at 清成 null（重新產生視為盟主還沒排）
  const sequence = orderType === 'linear' ? buildDraftSequence({ type: orderType, managerOrder: order, rounds: totalRounds }) : null
  // 失敗整段回滾——不會再出現「舊順位已刪、新順位沒寫進去」的聯盟；同時有人重複初始化由函式的鎖擋下
  const { data: initResult, error: initError } = await repo.draftInitRpc(leagueId, totalRounds, order, sequence)
  if (initError) throw initError
  if (!initResult?.ok) throw new ApiError(initResult?.status || 500, initResult?.error || '初始化失敗', initResult?.code ? { code: initResult.code } : undefined)
  return { message: `選秀已初始化：${shuffled.length} 隊、共 ${totalRounds} 輪`, total_picks: initResult.total_picks, order_type: orderType }
}

// 簡單的穩定雜湊（通知去重用：順序內容的部分；每次成功儲存另外加上儲存時間，見 reorderDraft）
const orderKey = (ids) => {
  let h = 5381
  for (const ch of ids.join(',')) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0
  return h.toString(36)
}

/**
 * 選秀開始前調整順位（#503、#511）。呼叫者已確認是聯盟管理員／共同管理員。
 *   managerOrder  調整後的第 1 輪順序（順序：其他輪同一順序；S型、盟主決定：其他輪依S型連動）
 * 條件（狀態是 pre-draft、順序已產生、沒有人被選走、成員集合）由資料庫 draft_reorder 在同一個交易、同一把鎖下檢查；
 * 成功時資料庫同時把 draft_order_decided_at 設成現在（盟主已排）。
 * 成功後通知所有成員（除了操作的人）：通知失敗不影響調整結果。
 * 通知去重（#519、#521）：去重鍵＝順序內容的雜湊 + 這次儲存的時間。
 *   · 「有沒有改變」與「儲存時間」都由資料庫 draft_reorder 在同一個交易、同一把鎖內算好並回傳（changed、saved_at；migration 20270173），
 *     網站不再自己先讀舊順序、事後讀儲存時間——那三步不在同一個交易，兩個請求交錯時會重複通知或漏通知（#521）。
 *   · 順位 A → B → 又改回 A：每次儲存的時間都不同（資料庫用 clock_timestamp()），所以每一次真的有改變的儲存都會通知。
 *   · 同一份順序重複送出（網路重送、連按、兩個請求同時送同一份）：後執行的請求看到的「修改前」已經是新順序，changed 為 false，不通知。
 * 部署順序相容：migration 20270173 還沒套用（回傳沒有 changed）時，退回舊做法——先讀舊的第 1 輪順序、事後讀 draft_order_decided_at。
 *   舊做法有上述的併發缺陷，只在套用 migration 之前使用；探測結果記在 reorderRpcReportsChange，已確定是新函式後就不再多讀一次。
 * 已知限制（#521 審查；不修，已評估）：migration 被 rollback 之後，每個「已探測為新版」的伺服器執行個體，在重新探測出舊版之前送出的儲存，
 *   若存的剛好是「相同順位」，都可能因為沒有預讀結果而多通知一次（reorderRpcReportsChange 是模組變數，每個執行中的伺服器執行個體各有一份）。
 *   循序操作時通常每個執行個體只發生一次；同一個執行個體若同時收到多個儲存請求，它們都可能在第一個回應回來前略過預讀，各多通知一次。
 *   原因：已探測為新版時不會在 RPC 前預讀舊順序；舊函式回傳沒有 changed，伺服器這時才知道函式被還原，但「呼叫前的順序」已讀不到，只能保守地當成有改變。
 *   之後該執行個體已切回舊做法（先預讀再比較），之後的請求不再多通知。
 *   消除它只有兩條路，都不採用：(1) 每次 RPC 前都預讀順位——新版函式的 changed 仍由資料庫在鎖內計算，預讀結果只在打到舊函式時才用，
 *   所以不會重新引入 #521 的併發競態；代價是每次儲存都多一次查詢，只為了 rollback 這種緊急狀況（#528 審查更正）；
 *   (2) 修改 migration 20270173——維護者規定本輪不改 migration。rollback 本身是緊急狀況，只影響「rollback 後、各執行個體重新探測前的儲存、存相同順位」，成本是多一封通知，可接受。
 *   tests/draft-reorder-changed.test.mjs 有 B→B（第一次多通知、第二次不通知）→ B→C 的案例固定這個行為。
 */
let reorderRpcReportsChange = null // null＝還不知道；true＝draft_reorder 會回 changed（20270173 已套用）；false＝舊函式
/** 測試用：清除「資料庫函式是不是新版」的探測結果 */
export const resetReorderRpcProbe = () => { reorderRpcReportsChange = null }

// 函式不存在（migration 20270183 還沒套用）：PostgREST 回 PGRST202，Postgres 直接回 42883
const isMissingFunction = (e) => e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function/i.test(e.message || ''))

/**
 * 盟主決定：一次儲存「每一輪」的順序（migration 20270183 的 draft_reorder_rounds）。
 * 資料庫檢查：方式必須是盟主決定、pre-draft、已產生順序、沒人被選走、輪數正確、每輪每位成員剛好一次。
 * 成功後的通知與 reorderDraft 相同（順位有改變才通知，去重鍵含內容雜湊與儲存時間）。
 */
async function reorderDraftRounds(leagueId, actorId, rounds) {
  if (!Array.isArray(rounds) || rounds.length === 0 || rounds.length > 100
    || !rounds.every((r) => Array.isArray(r) && r.length > 0 && r.length <= 50 && r.every(isUuid))) throw new ApiError(400, '順位資料不正確')
  const { data: result, error } = await repo.draftReorderRoundsRpc(leagueId, rounds)
  if (error) {
    if (isMissingFunction(error)) throw new ApiError(503, '每一輪自訂順序的功能還沒啟用，請稍後再試', { code: 'ROUNDS_UNAVAILABLE' })
    throw error
  }
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '調整順位失敗', result?.code ? { code: result.code } : undefined)
  const savedAt = result.saved_at ? String(result.saved_at) : String(Date.now())
  if (!result.changed) return { message: '選秀順位已更新', teams: result.teams, rounds: result.rounds, notified: 0, unchanged: true }
  const notified = await notifyOrderChanged(leagueId, actorId, `${orderKey(rounds.flat())}:${savedAt}`)
  return { message: '選秀順位已更新', teams: result.teams, rounds: result.rounds, notified }
}

// 通知所有成員（除了操作的人）：通知失敗不影響調整結果。回傳成功通知的人數。
async function notifyOrderChanged(leagueId, actorId, key) {
  const { data: members } = await repo.listMemberIds(leagueId)
  const { data: league } = await repo.findLeagueName(leagueId)
  let notified = 0
  for (const m of members || []) {
    if (m.manager_id === actorId) continue
    try {
      const { error: nErr } = await notify({
        managerId: m.manager_id, leagueId, kind: 'draft',
        title: `「${league?.league_name || '聯盟'}」選秀順位已調整`,
        body: '管理員調整了選秀順位，請到聯盟設定查看最新順序',
        link: `/league/${leagueId}/league_settings`, dedupe: `draft-order:${leagueId}:${key}`,
      })
      if (nErr) console.error('[draft-order] 通知失敗:', nErr)
      else notified += 1
    } catch (e) {
      console.error('[draft-order] 通知失敗:', e)
    }
  }
  return notified
}

export async function reorderDraft(leagueId, actorId, { managerOrder, rounds } = {}) {
  if (rounds !== undefined && rounds !== null) return reorderDraftRounds(leagueId, actorId, rounds)
  if (!Array.isArray(managerOrder) || managerOrder.length === 0 || managerOrder.length > 50 || !managerOrder.every(isUuid)) throw new ApiError(400, '順位資料不正確')
  if (new Set(managerOrder).size !== managerOrder.length) throw new ApiError(400, '順位資料不正確：玩家不能重複')
  // 只有「還不能確定資料庫函式已是新版」時才先讀舊順序（舊函式相容路徑；讀不到就當作有改變，寧可多通知一次也不漏）
  let before = null
  if (reorderRpcReportsChange !== true) {
    const { data: beforeRows } = await repo.listFirstRoundManagerIds(leagueId)
    before = (beforeRows || []).map((r) => r.manager_id)
  }
  const { data: result, error } = await repo.draftReorderRpc(leagueId, managerOrder)
  if (error) throw error
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '調整順位失敗', result?.code ? { code: result.code } : undefined)

  let changed
  let savedAt
  if (typeof result.changed === 'boolean') {
    // 新函式：資料庫在交易鎖內比較修改前後的籤表，直接回傳
    reorderRpcReportsChange = true
    changed = result.changed
    savedAt = result.saved_at ? String(result.saved_at) : String(Date.now())
  } else {
    // 舊函式（migration 20270173 還沒套用，或已還原）：舊做法
    reorderRpcReportsChange = false
    changed = !(before && before.length > 0 && sameOrder(before, managerOrder))
    savedAt = String(Date.now())
    if (changed) {
      try {
        const { data: mark, error: markError } = await repo.findOrderDecidedAt(leagueId)
        if (!markError && mark?.draft_order_decided_at) savedAt = String(mark.draft_order_decided_at)
      } catch { /* 用現在的時間 */ }
    }
  }

  // 順序沒有變：不通知
  if (!changed) {
    return { message: '選秀順位已更新', teams: result.teams, rounds: result.rounds, notified: 0, unchanged: true }
  }

  // 通知所有成員（除了操作的人）
  const notified = await notifyOrderChanged(leagueId, actorId, `${orderKey(managerOrder)}:${savedAt}`)
  return { message: '選秀順位已更新', teams: result.teams, rounds: result.rounds, notified }
}

export async function makePick(leagueId, managerId, playerId) {
  if (!isUuid(playerId)) throw new ApiError(400, '找不到這位球員')
  const { data: result, error } = await repo.draftMakePickRpc(leagueId, managerId, playerId)
  if (error) throw error
  if (!result?.ok) throw new ApiError(result?.status || 500, result?.error || '選秀失敗')
  return {}
}

// ───────────── 選秀陣容（由選秀結果自動排位）─────────────
export async function getDraftRoster(leagueId, managerId) {
  if (!leagueId || !managerId) throw new ApiError(400, '缺少聯盟編號或玩家編號')
  const [picksRes, settingsRes] = await Promise.all([repo.listManagerPicks(leagueId, managerId), repo.findRosterSettings(leagueId)])
  if (picksRes.error) {
    console.error('Error fetching draft picks for roster:', picksRes.error)
    throw new ApiError(500, '資料庫錯誤')
  }
  const data = picksRes.data || []
  const positionMap = await repo.positionMap([...new Set(data.map((item) => item.player_id).filter(Boolean))])
  const players = data.map((item) => ({
    player_id: item.player_id,
    pick_number: item.pick_number,
    name: item.player?.name,
    team: item.player?.team,
    batter_or_pitcher: item.player?.batter_or_pitcher,
    identity: item.player?.identity,
    original_name: item.player?.original_name,
    position_list: positionMap[item.player_id] || defaultPositionList(item.player?.batter_or_pitcher),
  }))
  const limit = settingsRes.data?.foreigner_active_limit
  const layout = computeDraftLayout(settingsRes.data?.roster_positions || {}, players, limit === null || limit === undefined ? null : parseInt(limit, 10))
  return {
    assignments: players.map((p) => ({ assignment_id: `auto-${p.player_id}`, league_id: leagueId, manager_id: managerId, roster_slot: layout.get(p.player_id), ...p })),
  }
}

// ───────────── 待選清單 ─────────────
export async function getQueue(leagueId, managerId) {
  if (!managerId) throw new ApiError(400, '缺少玩家編號')
  const { data: queue, error } = await repo.listQueue(leagueId, managerId)
  if (error) throw dbFail(error)
  // 已經被選走的球員不顯示（GET 只讀不寫，#114）；名次在回傳時重新編號
  const { data: takenPicks } = await repo.listTakenPlayerIds(leagueId)
  if (takenPicks && takenPicks.length > 0) {
    const takenSet = new Set(takenPicks.map((p) => p.player_id))
    const validQueue = (queue || []).filter((item) => !takenSet.has(item.player_id))
    if (validQueue.length !== (queue || []).length) return { queue: validQueue.map((item, i) => ({ ...item, rank_order: i + 1 })) }
  }
  return { queue }
}

export async function addToQueue(leagueId, managerId, playerId) {
  await assertNotManualEntry(leagueId)
  const { data: maxRankData } = await repo.maxQueueRank(leagueId, managerId)
  const nextRank = (maxRankData && maxRankData.length > 0) ? maxRankData[0].rank_order + 1 : 1
  const { error } = await repo.insertQueueItem({ league_id: leagueId, manager_id: managerId, player_id: playerId, rank_order: nextRank })
  if (error?.code === '23505') throw new ApiError(409, '球員已在待選清單中')
  if (error) throw dbFail(error)
  return {}
}

// items：[{ queue_id, rank_order }]；一次呼叫資料庫函式重排（#237），數量有上限
export async function reorderQueue(leagueId, managerId, items) {
  if (!items || !Array.isArray(items)) throw new ApiError(400, '項目內容格式錯誤')
  if (items.length > MAX_QUEUE_ITEMS) throw new ApiError(400, `佇列項目太多（最多 ${MAX_QUEUE_ITEMS} 筆）`)
  await assertNotManualEntry(leagueId)
  for (const item of items) {
    if (!item || typeof item.queue_id !== 'string' || !UUID_RE.test(item.queue_id) || !Number.isFinite(Number(item.rank_order))) throw new ApiError(400, '項目內容格式錯誤')
  }
  const queueIds = items
    .map((item, i) => ({ id: item.queue_id, rank: Number(item.rank_order), i }))
    .sort((x, y) => x.rank - y.rank || x.i - y.i)
    .map((x) => x.id)
  const { error } = await repo.reorderQueueRpc(leagueId, managerId, queueIds)
  if (error) throw dbFail(error)
  return {}
}

export async function removeFromQueue(leagueId, managerId, queueId) {
  const { error } = await repo.deleteQueueItem(leagueId, managerId, queueId)
  if (error) throw dbFail(error)
  return {}
}

// ───────────── 選秀狀態 ─────────────
// 逐筆補上守位（共用的 getPositionMap）。選秀室每幾秒輪詢一次狀態：守位查不到時照舊只是不顯示，
// 不讓整個狀態請求失敗（lenient，和原本忽略錯誤的行為相同）
async function attachPositions(picks) {
  if (!picks || picks.length === 0) return
  const playerIds = picks.map((p) => p.player_id).filter(Boolean)
  const posMap = await repo.positionMap(playerIds, { lenient: true })
  for (const pick of picks) {
    if (pick.player && posMap[pick.player_id]) pick.player.position_list = posMap[pick.player_id]
  }
}

async function runDraftTick(leagueId) {
  try {
    const { data, error } = await repo.tickLeague(leagueId)
    if (error) return { ok: false, error }
    return { ok: true, result: data }
  } catch (error) {
    return { ok: false, error }
  }
}

export async function getDraftState(leagueId) {
  const [statusRes, settingsRes, totalRes, remainingRes] = await Promise.all([
    repo.findStatus(leagueId), repo.findStateSettings(leagueId), repo.countPicks(leagueId), repo.countRemaining(leagueId),
  ])
  const settings = settingsRes.data
  const now = new Date()
  const startTime = settings?.live_draft_time ? new Date(settings.live_draft_time) : null
  const totalPicks = totalRes.count || 0
  const remainingPicks = remainingRes.count || 0

  // A：還沒產生選秀順序
  if (totalPicks === 0) {
    return { status: 'pre-draft', message: '尚未產生選秀順序', startTime: settings?.live_draft_time || null, serverTime: now.toISOString() }
  }

  // B：有順位、還有沒選的
  if (remainingPicks > 0) {
    let warning = null
    if (startTime && now >= startTime) {
      // 推進只交給資料庫（draft_tick_league）。呼叫失敗時只回傳目前的唯讀狀態並附警告，排程每 10 秒會再推進一次。
      const tick = await runDraftTick(leagueId)
      if (!tick.ok) {
        console.error('[DraftState] draft_tick_league failed; returning read-only state', tick.error)
        warning = '選秀進度更新暫時失敗，畫面為目前資料庫中的狀態，稍後會自動更新'
      }
    } else {
      // 還沒到開始時間：一律當作 pre-draft
      const [picksRes, nextPicksRes] = await Promise.all([repo.listTakenPicks(leagueId), repo.listUpcomingPicks(leagueId)])
      await attachPositions(picksRes.data)
      return {
        status: 'pre-draft',
        startTime: settings?.live_draft_time,
        serverTime: now.toISOString(),
        remainingPicks,
        picks: picksRes.data || [],
        nextPicks: nextPicksRes.data || [],
        foreignerActiveLimit: settings?.foreigner_active_limit,
      }
    }

    // 進行中
    const { data: currentPicks } = await repo.findCurrentPick(leagueId)
    const currentPick = currentPicks?.[0]
    if (!currentPick) {
      console.warn('[DraftState] Remaining > 0 but currentPick not found?')
      return { status: 'completed' }
    }

    // 第 1 順位的時限一律以「目前的選秀開始時間 + 每順位時間」為準（選秀時間被改過時，舊的時限會留著，倒數就會跳出幾小時甚至幾天）
    if (startTime && totalPicks > 0 && remainingPicks === totalPicks) {
      const expected = new Date(startTime.getTime() + draftPickDurationSeconds(settings?.live_draft_pick_time) * 1000)
      const stored = currentPick.deadline ? new Date(currentPick.deadline) : null
      if (!stored || Math.abs(stored.getTime() - expected.getTime()) > 2000) {
        const { error: fixErr } = await repo.setPickDeadline(currentPick.pick_id, expected.toISOString())
        if (!fixErr) currentPick.deadline = expected.toISOString()
      }
    }

    const [picksRes, nextPicksRes] = await Promise.all([repo.listTakenPicks(leagueId), repo.listUpcomingPicks(leagueId)])
    await attachPositions(picksRes.data)
    if (picksRes.error) console.error('[DraftState] Error fetching picks:', picksRes.error)
    if (nextPicksRes.error) console.error('[DraftState] Error fetching nextPicks:', nextPicksRes.error)
    return {
      status: 'active',
      currentPick,
      picks: picksRes.data || [],
      nextPicks: nextPicksRes.data || [],
      serverTime: now.toISOString(),
      foreignerActiveLimit: settings?.foreigner_active_limit,
      ...(warning ? { warning } : {}),
    }
  }

  // C：全部選完
  const { data: picks } = await repo.listTakenPicks(leagueId)
  await attachPositions(picks)
  return { status: 'completed', picks: picks || [], foreignerActiveLimit: settings?.foreigner_active_limit }
}
