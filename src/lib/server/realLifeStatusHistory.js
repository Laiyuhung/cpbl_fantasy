import 'server-only'
// 球員「某一天」在一軍還是二軍：依中職升降登錄（real_life_transactions）的紀錄推算。
//   · 狀態規則和資料庫觸發器 sync_cpbl_player_status 一樣：以該日（含）之前最後一筆異動為準
//       NEW_REGISTRATION → MINOR（二軍）　PROMOTION → MAJOR（一軍）　DEMOTION → MINOR　DEREGISTERED → DEREGISTERED（註銷）
//     沒有任何異動 → UNREGISTERED（未註冊）
//   · 換球季重置（20261129）之後，上一季的異動會留在封存表 real_life_transactions_<年>，現在這一季在 real_life_transactions。
//     所以查某年的日期，會同時看現在的表和那一年的封存表（封存表不存在就略過）。
//   · 球員完全沒有異動紀錄時回傳 null（代表「不知道」，呼叫端自己決定怎麼退回，例如用目前狀態）。
import supabaseAdmin from '@/lib/server/supabaseAdmin'

const TYPE_TO_STATUS = { NEW_REGISTRATION: 'MINOR', PROMOTION: 'MAJOR', DEMOTION: 'MINOR', DEREGISTERED: 'DEREGISTERED' }
const PAGE = 1000
const TTL_MS = 60 * 1000
const allCache = new Map() // key(years) → { at, byPlayer }

const isMissingTable = (error) => error && (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|Could not find the table/i.test(error.message || ''))
const yearOf = (date) => String(date || '').slice(0, 4)

export function tablesForYears(years) {
  return ['real_life_transactions', ...[...new Set(years.filter((y) => /^\d{4}$/.test(String(y))))].sort().map((y) => `real_life_transactions_${y}`)]
}

async function fetchTable(table, playerId) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    let q = supabaseAdmin.from(table).select('id, player_id, transaction_type, transaction_date, created_at').order('transaction_date', { ascending: true }).order('created_at', { ascending: true }).range(from, from + PAGE - 1)
    if (playerId) q = q.eq('player_id', playerId)
    const { data, error } = await q
    if (error) { if (isMissingTable(error)) return []; throw error }
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

function group(rows) {
  const seen = new Set()
  const by = new Map()
  for (const r of rows) {
    if (r.id && seen.has(r.id)) continue
    if (r.id) seen.add(r.id)
    if (!by.has(r.player_id)) by.set(r.player_id, [])
    by.get(r.player_id).push(r)
  }
  for (const list of by.values()) list.sort((a, b) => (a.transaction_date === b.transaction_date ? (a.created_at < b.created_at ? -1 : 1) : (a.transaction_date < b.transaction_date ? -1 : 1)))
  return by
}

/** 一位球員的異動紀錄（由舊到新），years 是會用到的日期的年份。 */
export async function getPlayerStatusRows(playerId, years) {
  const parts = await Promise.all(tablesForYears(years).map((t) => fetchTable(t, playerId)))
  return group(parts.flat()).get(playerId) || []
}

/** 所有球員的異動紀錄：Map(player_id → rows)，快取 60 秒。 */
export async function getAllStatusRows(years) {
  const key = tablesForYears(years).join(',')
  const hit = allCache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.byPlayer
  const parts = await Promise.all(tablesForYears(years).map((t) => fetchTable(t, null)))
  const byPlayer = group(parts.flat())
  if (allCache.size > 10) allCache.clear()
  allCache.set(key, { at: Date.now(), byPlayer })
  return byPlayer
}

/** rows（一位球員的紀錄，由舊到新）在 date 那天的狀態；沒有任何紀錄回傳 null。 */
export function statusOn(rows, date) {
  if (!rows || rows.length === 0) return null
  let status = 'UNREGISTERED'
  for (const r of rows) {
    if (r.transaction_date > date) break
    status = TYPE_TO_STATUS[r.transaction_type] || status
  }
  return status
}

export { yearOf }
