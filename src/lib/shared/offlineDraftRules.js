// 手動登錄選秀（離線登錄）草稿的驗證規則（#503／#511；設計文件 docs/design/offline-draft.md 2.6、3.1）。純函式，前後端共用。
//
// 同一套規則有兩份實作：這裡（網站端早期驗證、畫面即時標示）與資料庫 _offline_draft_violations（20270180，最終驗證，只有它的結果有效）。
// 兩份實作用同一組測試資料對照（tests/offline-draft-rules.test.mjs）：違規的代碼、對象與訊息必須逐字相同。改這裡就要一起改 SQL。
//
// 規則（mode：'draft'＝儲存草稿；'submit'＝送出，含 draft 的全部規則）：
//   R1 這一隊必須是目前的聯盟成員
//   R2 第幾位（slot）在 1..rounds；同一隊同一位不能重複
//   R3 球員存在而且 available = true
//   R4 同一聯盟的球員不能重複（跨隊、同隊都算；第一次出現的不算違規，之後的才算）
//   R5 每隊人數 ≤ rounds
//   R6 每隊外籍人數 ≤ foreigner_active_limit（null＝不限；與即時選秀同一個上限）
//   R7 每隊外籍人數 ≤ foreigner_on_team_limit（null＝不限；防護用，正常資料下 R6 會先觸發）
//   R9 （只在送出）每隊人數剛好等於 rounds
//   R8（有任何違規就整張拒絕儲存）與 R10（送出時重新檢查 R3、R6）由呼叫端負責：拿這裡的結果決定要不要寫入。
//
// 違規一律依（代碼、玩家、第幾位、球員）排序（字串用逐字元比較，與 SQL 的 collate "C" 相同），兩份實作才能逐筆比較。

export const OFFLINE_DRAFT_MAX_ENTRIES = 1000

export const OFFLINE_DRAFT_MESSAGES = {
  R1: () => '這位玩家不在聯盟中',
  R2_RANGE: (slot, rounds) => `第 ${slot} 位超出每隊人數（${rounds}）`,
  R2_DUP: (slot) => `第 ${slot} 位重複登錄`,
  R3: () => '這位球員目前不可選',
  R4: (team) => `這位球員已登錄在 ${team}`,
  R5: (team, rounds) => `${team} 超過每隊人數上限（${rounds}）`,
  R6: (team, limit) => `${team}：外籍球員已達上限（${limit}），不能再選外籍球員`,
  R7: (team, limit) => `${team}：外籍球員超過名單上限（${limit}）`,
  R9: (team, missing) => `${team} 還差 ${missing} 位`,
}

/** 不在聯盟裡的玩家（R1）在 R4 訊息裡的稱呼 */
export const OFFLINE_DRAFT_UNKNOWN_TEAM = '其他隊'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 草稿內容的格式：陣列，每筆 { managerId, slot, playerId }（玩家與球員是 uuid、slot 是整數），最多 OFFLINE_DRAFT_MAX_ENTRIES 筆。
 * 格式不對回錯誤訊息（整份拒絕，不跑規則）；正確回 null。資料庫端的格式檢查與這裡相同（訊息也相同）。
 */
export const OFFLINE_DRAFT_FORMAT_ERROR = '草稿內容格式不正確'
export function offlineDraftFormatError(entries) {
  if (!Array.isArray(entries) || entries.length > OFFLINE_DRAFT_MAX_ENTRIES) return OFFLINE_DRAFT_FORMAT_ERROR
  for (const e of entries) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return OFFLINE_DRAFT_FORMAT_ERROR
    if (typeof e.managerId !== 'string' || !UUID_RE.test(e.managerId)) return OFFLINE_DRAFT_FORMAT_ERROR
    if (typeof e.playerId !== 'string' || !UUID_RE.test(e.playerId)) return OFFLINE_DRAFT_FORMAT_ERROR
    if (!Number.isInteger(e.slot) || Math.abs(e.slot) > 100000) return OFFLINE_DRAFT_FORMAT_ERROR
  }
  return null
}

const cmp = (a, b) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1)
export function sortViolations(list) {
  return [...list].sort((a, b) => cmp(a.code, b.code) || cmp(a.managerId, b.managerId) || cmp(a.slot, b.slot) || cmp(a.playerId, b.playerId) || cmp(a.message, b.message))
}

/**
 * 驗證草稿。uuid 一律比小寫。
 *   rounds   每隊人數（開始登錄時的快照）
 *   members  [{ managerId, nickname }]：目前的聯盟成員
 *   entries  [{ managerId, slot, playerId }]（先用 offlineDraftFormatError 檢查格式）
 *   players  { [playerId]: { available, identity } }：草稿裡出現的球員（沒有的視為不存在）
 *   limits   { foreignerActive, foreignerOnTeam }：整數或 null（不限）
 *   mode     'draft' | 'submit'
 * 回傳排序過的 [{ code, managerId, slot, playerId, message }]（隊伍規則的 slot、playerId 是 null）；空陣列＝通過。
 */
export function validateOfflineDraft({ rounds, members, entries, players, limits = {}, mode = 'draft' }) {
  const out = []
  const lc = (v) => String(v).toLowerCase()
  const names = new Map(members.map((m) => [lc(m.managerId), m.nickname]))
  const playerOf = (id) => players?.[id] ?? players?.[lc(id)] ?? null
  const seenSlot = new Set()
  const firstOwner = new Map()
  const perTeam = new Map(members.map((m) => [lc(m.managerId), { count: 0, foreign: 0 }]))

  entries.forEach((raw) => {
    const e = { managerId: lc(raw.managerId), slot: raw.slot, playerId: lc(raw.playerId) }
    const base = { managerId: e.managerId, slot: e.slot, playerId: e.playerId }
    const isMember = names.has(e.managerId)
    if (!isMember) out.push({ code: 'R1', ...base, message: OFFLINE_DRAFT_MESSAGES.R1() })
    if (e.slot < 1 || e.slot > rounds) out.push({ code: 'R2', ...base, message: OFFLINE_DRAFT_MESSAGES.R2_RANGE(e.slot, rounds) })
    const slotKey = `${e.managerId}:${e.slot}`
    if (seenSlot.has(slotKey)) out.push({ code: 'R2', ...base, message: OFFLINE_DRAFT_MESSAGES.R2_DUP(e.slot) })
    seenSlot.add(slotKey)
    const p = playerOf(e.playerId)
    if (!p || p.available !== true) out.push({ code: 'R3', ...base, message: OFFLINE_DRAFT_MESSAGES.R3() })
    if (firstOwner.has(e.playerId)) {
      out.push({ code: 'R4', ...base, message: OFFLINE_DRAFT_MESSAGES.R4(names.get(firstOwner.get(e.playerId)) ?? OFFLINE_DRAFT_UNKNOWN_TEAM) })
    } else {
      firstOwner.set(e.playerId, e.managerId)
    }
    if (isMember) {
      const t = perTeam.get(e.managerId)
      t.count++
      if (p?.identity === 'foreigner') t.foreign++
    }
  })

  for (const m of members) {
    const id = lc(m.managerId)
    const t = perTeam.get(id)
    const team = { managerId: id, slot: null, playerId: null }
    if (t.count > rounds) out.push({ code: 'R5', ...team, message: OFFLINE_DRAFT_MESSAGES.R5(m.nickname, rounds) })
    if (limits.foreignerActive !== null && limits.foreignerActive !== undefined && t.foreign > limits.foreignerActive) {
      out.push({ code: 'R6', ...team, message: OFFLINE_DRAFT_MESSAGES.R6(m.nickname, limits.foreignerActive) })
    }
    if (limits.foreignerOnTeam !== null && limits.foreignerOnTeam !== undefined && t.foreign > limits.foreignerOnTeam) {
      out.push({ code: 'R7', ...team, message: OFFLINE_DRAFT_MESSAGES.R7(m.nickname, limits.foreignerOnTeam) })
    }
    if (mode === 'submit' && t.count < rounds) out.push({ code: 'R9', ...team, message: OFFLINE_DRAFT_MESSAGES.R9(m.nickname, rounds - t.count) })
  }
  return sortViolations(out)
}
