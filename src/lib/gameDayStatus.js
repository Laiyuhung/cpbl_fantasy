// 單日數據的「未上場」判斷。
// 規則：球員那天所屬的球隊「已經登錄」當天的比賽數據，但球員自己沒有數據 → 未上場。
//   · 已登錄：cpbl_schedule_2026 當天的一軍比賽（沒延賽），每一場在 stats_entry_log_2026 都有該隊的紀錄。
//     （雙重賽要兩場都登錄完才算，否則可能是還沒登錄到他上場的那一場。）
//   · 球員那天所屬的球隊：player_team_history（轉隊紀錄）。沒有這張表或沒有紀錄時退回 player_list.team。
//   · 只算目前狀態是 MAJOR（一軍）的球員，二軍、註銷、未註冊的不顯示未上場。
import supabaseAdmin from '@/lib/supabaseAdmin'

const TTL_MS = 60 * 1000
const cache = new Map()

export function taiwanDate(offsetDays = 0) {
  const t = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000)
  return t.toISOString().slice(0, 10)
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

async function registeredTeamsOn(date) {
  const { data: games } = await supabaseAdmin
    .from('cpbl_schedule_2026')
    .select('uuid, away, home, is_postponed, major_game')
    .eq('date', date)
    .eq('major_game', true)
  const live = (games || []).filter((g) => !g.is_postponed)
  if (live.length === 0) return new Set()

  const { data: logs } = await supabaseAdmin
    .from('stats_entry_log_2026')
    .select('game_uuid, team')
    .in('game_uuid', live.map((g) => g.uuid))
  const logged = new Set((logs || []).map((l) => `${l.game_uuid}|${l.team}`))

  const perTeam = new Map() // team → 當天每一場是否都登錄
  for (const g of live) {
    for (const team of [g.away, g.home]) {
      const ok = logged.has(`${g.uuid}|${team}`)
      perTeam.set(team, (perTeam.get(team) ?? true) && ok)
    }
  }
  return new Set([...perTeam].filter(([, ok]) => ok).map(([team]) => team))
}

const regCache = new Map()
/** date 當天「已登錄」的球隊（Set），快取 60 秒。 */
export async function getRegisteredTeams(date) {
  if (!isDate(date)) return new Set()
  const hit = regCache.get(date)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.teams
  const teams = await registeredTeamsOn(date)
  regCache.set(date, { at: Date.now(), teams })
  return teams
}

async function teamHistory() {
  const { data, error } = await supabaseAdmin
    .from('player_team_history')
    .select('player_id, team, start_date, end_date')
  if (error) return null // 還沒建表：退回 player_list.team
  const byPlayer = new Map()
  for (const h of data || []) {
    if (!byPlayer.has(h.player_id)) byPlayer.set(h.player_id, [])
    byPlayer.get(h.player_id).push(h)
  }
  return byPlayer
}

/** 某位球員在 date 那天所屬的球隊：依轉隊紀錄（含起訖日），沒有紀錄就用 fallbackTeam。 */
export function pickTeamOn(historyRows, date, fallbackTeam) {
  const hit = (historyRows || [])
    .filter((h) => h.start_date <= date && (!h.end_date || h.end_date >= date))
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1))[0]
  return hit ? hit.team : fallbackTeam
}

async function compute(date) {
  const teams = await getRegisteredTeams(date)
  if (teams.size === 0) return { date, registered_teams: [], dnp_player_ids: [] }

  const since = new Date(new Date(`${date}T00:00:00Z`).getTime() - 14 * 86400000).toISOString().slice(0, 10)
  const [{ data: majors }, { data: players }, { data: bat }, { data: pit }, { data: recentBat }, { data: recentPit }, history] = await Promise.all([
    supabaseAdmin.from('real_life_player_status').select('player_id').eq('status', 'MAJOR'),
    supabaseAdmin.from('player_list').select('player_id, team'),
    supabaseAdmin.from('batting_stats_2026').select('player_id').eq('game_date', date).eq('is_major', true),
    supabaseAdmin.from('pitching_stats_2026').select('player_id').eq('game_date', date).eq('is_major', true),
    supabaseAdmin.from('batting_stats_2026').select('player_id').gte('game_date', since).lt('game_date', date).eq('is_major', true),
    supabaseAdmin.from('pitching_stats_2026').select('player_id').gte('game_date', since).lt('game_date', date).eq('is_major', true),
    teamHistory(),
  ])
  // 一軍：目前狀態是 MAJOR，或前 14 天內一軍有出賽過（球季末被降二軍的球員也算）
  const major = new Set([...(majors || []), ...(recentBat || []), ...(recentPit || [])].map((r) => r.player_id))
  const played = new Set([...(bat || []), ...(pit || [])].map((r) => r.player_id).filter(Boolean))

  const teamOn = (p) => pickTeamOn(history?.get(p.player_id), date, p.team)

  const dnp = (players || [])
    .filter((p) => major.has(p.player_id) && !played.has(p.player_id) && teams.has(teamOn(p)))
    .map((p) => p.player_id)
  return { date, registered_teams: [...teams], dnp_player_ids: dnp }
}

/** { date, registered_teams, dnp_player_ids }，快取 60 秒。日期格式不對時回空結果。 */
export async function getGameDayStatus(date) {
  if (!isDate(date)) return { date, registered_teams: [], dnp_player_ids: [] }
  const hit = cache.get(date)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const value = await compute(date)
  cache.set(date, { at: Date.now(), value })
  return value
}
