// 手動登錄選秀（#503／#511）逐輪（round by round）顯示的純函式：籤表（draft_picks）＋草稿內容 → 每一輪、每一個順位的列。前後端共用、方便測試。
//
// 資料模型不變：草稿內容是「每隊第 k 位球員（slot = k）」。每隊在每一輪恰好有一個順位，所以「隊伍 T 在第 r 輪的順位」就是 T 的 slot r。
// 送出時資料庫（offline_draft_submit，20270180）把「每隊依 slot 排序的第 k 位球員」寫到「該隊依 pick_number 排序的第 k 個順位」；
// 這裡用同一條規則算 slot（隊伍自己的順位依 pick_number 排序後的序號），所以畫面上的「第 r 輪」與送出後寫進資料庫的輪次一定一致。

const lc = (v) => String(v).toLowerCase()

/**
 * 逐輪視圖。
 *   picks    [{ pickNumber, round, managerId, nickname?, playerId? }]（順序不拘；pickNumber 是 overall 順位）
 *   teams    [{ managerId, nickname }]：暱稱來源（picks 自帶 nickname 時以 picks 為準）
 *   entries  [{ managerId, slot, playerId }]：草稿內容；picks 自帶 playerId（已送出）時以 picks 為準
 *   rounds   每隊人數（輪數）；超過的順位會被忽略
 * 回傳 [{ round, size, filled, picks: [{ round, indexInRound, roundSize, pickNumber, managerId, nickname, slot, playerId }] }]（輪由小到大、順位由小到大）
 */
export function buildRoundView({ picks, teams, entries, rounds }) {
  const names = new Map((teams || []).map((t) => [lc(t.managerId), t.nickname]))
  const bySlot = new Map((entries || []).map((e) => [`${lc(e.managerId)}:${e.slot}`, e.playerId]))
  const sorted = [...(picks || [])].filter(Boolean).sort((a, b) => a.pickNumber - b.pickNumber)
  const ordinal = new Map()
  const byRound = new Map()
  for (const p of sorted) {
    const key = lc(p.managerId)
    const slot = (ordinal.get(key) || 0) + 1
    ordinal.set(key, slot)
    if (!Number.isInteger(p.round) || p.round < 1) continue
    if (Number.isInteger(rounds) && p.round > rounds) continue
    const playerId = p.playerId ?? bySlot.get(`${key}:${slot}`) ?? null
    const row = { round: p.round, indexInRound: 0, roundSize: 0, pickNumber: p.pickNumber, managerId: p.managerId, nickname: p.nickname ?? names.get(key) ?? '未知玩家', slot, playerId }
    if (!byRound.has(p.round)) byRound.set(p.round, [])
    byRound.get(p.round).push(row)
  }
  return [...byRound.keys()].sort((a, b) => a - b).map((round) => {
    const list = byRound.get(round)
    list.forEach((r, i) => { r.indexInRound = i + 1; r.roundSize = list.length })
    return { round, size: list.length, filled: list.filter((r) => r.playerId).length, picks: list }
  })
}

/** 逐輪視圖 → 草稿內容（只含有球員的順位；與 entriesFromGrid 的輸出可以互轉） */
export function entriesFromRoundView(view) {
  const out = []
  for (const r of view || []) for (const p of r.picks) if (p.playerId) out.push({ managerId: p.managerId, slot: p.slot, playerId: p.playerId })
  return out
}

/** 這一隊下一個還沒填的順位（pick_number 最小的空格）；都填滿回 null */
export function nextEmptyPick(view, managerId) {
  const id = lc(managerId)
  let best = null
  for (const r of view || []) for (const p of r.picks) if (lc(p.managerId) === id && !p.playerId && (best === null || p.pickNumber < best.pickNumber)) best = p
  return best
}

/** 第 1 輪的順序 → DraftOrderEditor 要的 [{ manager_id, nickname }] */
export function firstRoundFromView(view) {
  return (view?.[0]?.picks || []).map((p) => ({ manager_id: p.managerId, nickname: p.nickname }))
}

/** 每一輪的 manager_id 順序（陣列的陣列）→ DraftOrderEditor 在「盟主決定」逐輪調整用 */
export function roundOrdersFromView(view) {
  return (view || []).map((r) => r.picks.map((p) => p.managerId))
}

/** 「2-3」＝第 2 輪第 3 個順位（輪-該輪第幾個；不補零，10-3 照同格式） */
export const roundLabel = (p) => `${p.round}-${p.indexInRound}`
/** 「第 9 順位」（overall，pick_number；輪內位置用 roundLabel 的「輪-順位」） */
export const overallLabel = (p) => `第 ${p.pickNumber} 順位`

/**
 * 籤表讀不到時的備用順位：每輪都照成員順序（只為了讓管理員仍能填寫，畫面會提醒「找不到選秀順位」）。
 */
export function syntheticPicks(teams, rounds) {
  const out = []
  let n = 0
  for (let r = 1; r <= rounds; r++) for (const t of teams) out.push({ pickNumber: ++n, round: r, managerId: t.managerId, nickname: t.nickname })
  return out
}
