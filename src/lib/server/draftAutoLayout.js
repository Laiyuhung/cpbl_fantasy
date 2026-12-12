import 'server-only'
// 選秀陣容自動排位：把一位玩家選到的球員，盡量填進先發格位，放不下的才放 BN。
// 做法與陣容頁「Start Active」相同：以守位資格做二分圖配對，求出最多人能先發的排法
// （配對時守位較少的球員先排；同一位球員優先放專屬守位，其次 CI/MI/OF，最後 Util/P）。
import { isNaSlotKey } from '@/lib/shared/rosterSlots'

// 先發格位的優先順序（越前面越「專屬」）
export const ACTIVE_POSITIONS_ORDER = ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util', 'SP', 'RP', 'P']

const isForeigner = (player) => ['foreigner', 'f'].includes(String(player?.identity || '').toLowerCase())

/** 格位鍵：同一守位有多格時加編號（C、1B… 單格不加，SP1、SP2… 多格加） */
export function slotKeysOf(rosterPositions) {
  const out = []
  for (const [slot, rawCount] of Object.entries(rosterPositions || {})) {
    if (isNaSlotKey(slot)) continue
    const count = parseInt(rawCount, 10) || 0
    for (let i = 0; i < count; i++) out.push({ slot, key: count > 1 ? `${slot}${i + 1}` : slot })
  }
  return out
}

function eligiblePositions(player, activeCounts) {
  const list = String(player.position_list || '').split(',').map(p => p.trim()).filter(Boolean)
  if (player.batter_or_pitcher === 'batter') list.push('Util')
  if (player.batter_or_pitcher === 'pitcher') list.push('P')
  return [...new Set(list)].filter(pos => ACTIVE_POSITIONS_ORDER.includes(pos) && activeCounts[pos] > 0)
}

/**
 * @param rosterPositions 聯盟的格位設定，例如 { C:1, SP:2, Util:1, BN:3 }
 * @param players [{ player_id, batter_or_pitcher, position_list, identity, pick_number }]（依選秀順序）
 * @param foreignerActiveLimit 先發外籍球員上限（null 代表不限）
 * @returns Map<player_id, slotKey>
 */
export function computeDraftLayout(rosterPositions, players, foreignerActiveLimit = null) {
  const allSlots = slotKeysOf(rosterPositions)
  const activeSlots = allSlots.filter(s => ACTIVE_POSITIONS_ORDER.includes(s.slot))
  const benchSlots = allSlots.filter(s => !ACTIVE_POSITIONS_ORDER.includes(s.slot))
  const activeCounts = {}
  for (const s of activeSlots) activeCounts[s.slot] = (activeCounts[s.slot] || 0) + 1

  const entries = players.map((player, order) => ({
    player,
    order,
    positions: eligiblePositions(player, activeCounts),
  }))

  // 先發外籍名額：超過上限的外籍球員直接放 BN（保留可放守位最少、選得早的）
  let allowed = entries
  if (foreignerActiveLimit !== null && foreignerActiveLimit !== undefined) {
    const foreigners = entries.filter(e => isForeigner(e.player))
      .sort((a, b) => a.positions.length - b.positions.length || a.order - b.order)
    const blocked = new Set(foreigners.slice(Math.max(0, foreignerActiveLimit)).map(e => e.player.player_id))
    allowed = entries.filter(e => !blocked.has(e.player.player_id))
  }

  const candidates = allowed
    .map(e => ({
      ...e,
      slots: e.positions
        .slice()
        .sort((a, b) => ACTIVE_POSITIONS_ORDER.indexOf(a) - ACTIVE_POSITIONS_ORDER.indexOf(b))
        .flatMap(pos => activeSlots.filter(s => s.slot === pos)),
    }))
    .filter(e => e.slots.length > 0)
    .sort((a, b) => a.slots.length - b.slots.length || a.order - b.order)

  const byId = new Map(candidates.map(c => [c.player.player_id, c]))
  const slotOwner = new Map() // slotKey -> player_id
  const tryMatch = (cand, visited) => {
    for (const slot of cand.slots) {
      if (visited.has(slot.key)) continue
      visited.add(slot.key)
      const owner = slotOwner.get(slot.key)
      if (!owner || tryMatch(byId.get(owner), visited)) {
        slotOwner.set(slot.key, cand.player.player_id)
        return true
      }
    }
    return false
  }
  candidates.forEach(c => tryMatch(c, new Set()))

  const layout = new Map()
  for (const [slotKey, playerId] of slotOwner.entries()) layout.set(playerId, slotKey)

  // 沒排進先發的放 BN；BN 格不夠時仍編號放入，確保每位球員都看得到
  const benchKeys = benchSlots.filter(s => s.slot === 'BN').map(s => s.key)
  let extra = benchKeys.length
  for (const e of entries) {
    if (layout.has(e.player.player_id)) continue
    const key = benchKeys.shift()
    if (key) layout.set(e.player.player_id, key)
    else { extra += 1; layout.set(e.player.player_id, `BN${extra}`) }
  }
  return layout
}
