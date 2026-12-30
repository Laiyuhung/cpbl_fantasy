// 手動登錄選秀編輯器（#503／#511 P5）的純函式：草稿內容 ↔ 每隊格子、每隊人數與外籍計數、違規對應到格子。前後端共用、方便測試。
// 驗證規則本身在 offlineDraftRules.js（與資料庫逐字相同）；這裡只負責畫面需要的資料整理。

/** 草稿內容 → { [managerId]: [第 1 位, …, 第 rounds 位] }（空格是 null）。超出範圍的 slot 不放進格子（資料庫已保證不會有）。 */
export function gridFromEntries(entries, members, rounds) {
  const grid = Object.fromEntries(members.map((m) => [m.managerId, Array.from({ length: rounds }, () => null)]))
  for (const e of entries || []) {
    const row = grid[e.managerId]
    if (row && e.slot >= 1 && e.slot <= rounds) row[e.slot - 1] = e.playerId
  }
  return grid
}

/** 每隊格子 → 草稿內容（依成員順序、第幾位排序；空格不送） */
export function entriesFromGrid(grid, members) {
  const out = []
  for (const m of members) {
    ;(grid[m.managerId] || []).forEach((playerId, i) => { if (playerId) out.push({ managerId: m.managerId, slot: i + 1, playerId }) })
  }
  return out
}

const key = (e) => `${String(e.managerId).toLowerCase()}:${e.slot}:${String(e.playerId).toLowerCase()}`
/** 兩份草稿內容是否相同（不看順序） */
export function sameEntries(a, b) {
  if ((a || []).length !== (b || []).length) return false
  const set = new Set((a || []).map(key))
  return (b || []).every((e) => set.has(key(e)))
}

/** 球員 → 登錄在哪一隊（同一位球員出現多次時取第一次，與規則 R4 相同） */
export function ownerMap(grid, members) {
  const owners = new Map()
  for (const m of members) for (const p of grid[m.managerId] || []) if (p && !owners.has(p)) owners.set(p, m.managerId)
  return owners
}

/** 每隊的人數與外籍人數 → { [managerId]: { count, foreign } } */
export function teamSummaries(grid, members, playersById) {
  const out = {}
  for (const m of members) {
    const row = (grid[m.managerId] || []).filter(Boolean)
    out[m.managerId] = { count: row.length, foreign: row.filter((p) => playersById?.[p]?.identity === 'foreigner').length }
  }
  return out
}

/** 違規清單 → { cells: { 'managerId:slot': [訊息…] }, teams: { managerId: [訊息…] }, other: [訊息…] } */
export function violationsByCell(violations) {
  const cells = {}, teams = {}, other = []
  for (const v of violations || []) {
    if (v.managerId && v.slot !== null && v.slot !== undefined) (cells[`${v.managerId}:${v.slot}`] ||= []).push(v.message)
    else if (v.managerId) (teams[v.managerId] ||= []).push(v.message)
    else other.push(v.message)
  }
  return { cells, teams, other }
}

/** 搜尋球員（姓名或球隊，不分大小寫），最多 limit 位；已登錄的排在後面 */
export function searchPlayers(players, term, { owners = new Map(), limit = 30 } = {}) {
  const t = String(term || '').trim().toLowerCase()
  const list = (players || []).filter((p) => !t || String(p.name || '').toLowerCase().includes(t) || String(p.team || '').toLowerCase().includes(t))
  list.sort((a, b) => Number(owners.has(a.player_id)) - Number(owners.has(b.player_id)))
  return list.slice(0, limit)
}
