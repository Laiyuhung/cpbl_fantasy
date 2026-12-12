import 'server-only'
// 陣容往後同步。
//
// league_roster_positions 是「每位球員 × 每一天」各一筆。規則：
//   任何一次異動（移動守位、新增球員、釋出球員）發生在某一天之後，
//   那一天的完整陣容就是之後每一天的陣容 ——「最後動過的那天」說了算。
//
// 如果只更新被異動的那幾位球員（舊做法），先排過未來陣容、再回頭改今天時，
// 未來日期會出現兩個人擠同一個守位。所以每次異動後都要呼叫這個函式，
// 把來源日的整份陣容覆蓋到之後所有日期。
//
// 這個檔案刻意不 import 其他模組（supabase client 由呼叫端傳入），方便單獨測試。

const TABLE = 'league_roster_positions'
const BENCH = 'BN'

/**
 * 把 fromDate 當天的陣容覆蓋到之後的每一天。
 *
 * - fromDate 當天沒有陣容（例如季前）時，改用之後最近一個有陣容的日子當來源。
 * - 只存在於未來日期、來源日沒有的球員（例如之後才生效的異動）一律放到 BN，
 *   避免跟來源日的先發球員搶同一個守位。BN 沒有人數上限，所以一定放得下。
 *
 * @returns {{ sourceDate: string|null, positions: number }}
 */
export async function syncRosterForward(supabase, { leagueId, managerId, fromDate }) {
  const scoped = () =>
    supabase.from(TABLE).select('player_id, position').eq('league_id', leagueId).eq('manager_id', managerId)

  let sourceDate = fromDate
  let { data: source, error } = await scoped().eq('game_date', fromDate)
  if (error) throw error

  if (!source || source.length === 0) {
    const { data: next, error: nextError } = await supabase
      .from(TABLE)
      .select('game_date')
      .eq('league_id', leagueId)
      .eq('manager_id', managerId)
      .gt('game_date', fromDate)
      .order('game_date', { ascending: true })
      .limit(1)
    if (nextError) throw nextError
    if (!next || next.length === 0) return { sourceDate: null, positions: 0 }

    sourceDate = next[0].game_date
    ;({ data: source, error } = await scoped().eq('game_date', sourceDate))
    if (error) throw error
  }

  // 依守位分組，每個守位一次更新；已經在正確守位的資料列不重寫
  const playersByPosition = new Map()
  for (const row of source) {
    if (!playersByPosition.has(row.position)) playersByPosition.set(row.position, [])
    playersByPosition.get(row.position).push(row.player_id)
  }

  const writes = [...playersByPosition].map(([position, playerIds]) =>
    supabase
      .from(TABLE)
      .update({ position })
      .eq('league_id', leagueId)
      .eq('manager_id', managerId)
      .gt('game_date', sourceDate)
      .in('player_id', playerIds)
      .neq('position', position)
  )

  const sourceIds = source.map((row) => row.player_id)
  writes.push(
    supabase
      .from(TABLE)
      .update({ position: BENCH })
      .eq('league_id', leagueId)
      .eq('manager_id', managerId)
      .gt('game_date', sourceDate)
      .not('player_id', 'in', `(${sourceIds.join(',')})`)
      .neq('position', BENCH)
  )

  const results = await Promise.all(writes)
  const failed = results.find((r) => r.error)
  if (failed) throw failed.error

  return { sourceDate, positions: playersByPosition.size }
}
