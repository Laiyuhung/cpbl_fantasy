import 'server-only'
// 單日數據的「未上場」判斷。
// 規則：球員那天所屬的球隊「已經登錄」當天的比賽數據，但球員自己沒有數據 → 未上場。
//   · 已登錄：cpbl_schedule 當天的一軍比賽（沒延賽），每一場在 stats_entry_log（唯讀視圖，從數據推算）都有該隊的紀錄。
//     （雙重賽要兩場都登錄完才算，否則可能是還沒登錄到他上場的那一場。）
//   · 球員那天所屬的球隊：player_team_history（轉隊紀錄，見 src/lib/server/playerTeams.js）。沒有紀錄時退回 player_list.team。
//   · 球員「那一天」的軍別看升降紀錄（見 src/lib/server/realLifeStatusHistory.js）：
//       一軍期間 → 未上場（dnp_player_ids）；二軍期間 → 標示「二軍」（minor_player_ids）；註銷、未註冊都不標。
//     沒有任何升降紀錄的球員，才退回舊的猜法（目前是一軍，或前 14 天內一軍出賽過）。
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { getTeamHistory, pickTeamOn } from '@/lib/server/playerTeams'
import { pagedQuery } from '@/lib/server/pagedQuery'
import { getAllStatusRows, statusOn, yearOf } from '@/lib/server/realLifeStatusHistory'
import { taiwanDateOfMs } from '@/lib/shared/taiwanDate'

const TTL_MS = 60 * 1000
const cache = new Map()

export function taiwanDate(offsetDays = 0) {
  return taiwanDateOfMs(Date.now() + offsetDays * 86400 * 1000)
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

async function registeredTeamsOn(date) {
  const { data: games } = await supabaseAdmin
    .from('cpbl_schedule')
    .select('uuid, away, home, is_postponed, major_game')
    .eq('date', date)
    .eq('major_game', true)
  const live = (games || []).filter((g) => !g.is_postponed)
  if (live.length === 0) return new Set()

  const { data: logs } = await supabaseAdmin
    .from('stats_entry_log')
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

async function compute(date) {
  const teams = await getRegisteredTeams(date)
  if (teams.size === 0) return { date, registered_teams: [], dnp_player_ids: [], minor_player_ids: [] }

  const since = new Date(new Date(`${date}T00:00:00Z`).getTime() - 14 * 86400000).toISOString().slice(0, 10)
  const [{ data: majors }, { data: players }, { data: bat }, { data: pit }, { data: recentBat }, { data: recentPit }, history, statusRows] = await Promise.all([
    supabaseAdmin.from('real_life_player_status').select('player_id').eq('status', 'MAJOR'),
    supabaseAdmin.from('player_list').select('player_id, team'),
    supabaseAdmin.from('batting_stats').select('player_id').eq('game_date', date).eq('is_major', true),
    supabaseAdmin.from('pitching_stats').select('player_id').eq('game_date', date).eq('is_major', true),
    // 前 14 天的出賽列：實測任一 14 天窗口最多 809 列（單日最多 102），接近 PostgREST 單次 1000 列上限，
    // 超過會靜默少資料，所以分頁讀完（以 id 排序才穩定）
    pagedQuery(() => supabaseAdmin.from('batting_stats').select('player_id').gte('game_date', since).lt('game_date', date).eq('is_major', true).order('id')),
    pagedQuery(() => supabaseAdmin.from('pitching_stats').select('player_id').gte('game_date', since).lt('game_date', date).eq('is_major', true).order('id')),
    getTeamHistory(),
    getAllStatusRows([yearOf(date)]).catch(() => new Map()), // 升降紀錄：算出球員「那一天」在一軍還是二軍
  ])
  // 沒有升降紀錄的球員（舊資料）才退回舊的猜法：目前狀態是 MAJOR，或前 14 天內一軍有出賽過
  const majorGuess = new Set([...(majors || []), ...(recentBat || []), ...(recentPit || [])].map((r) => r.player_id))
  const played = new Set([...(bat || []), ...(pit || [])].map((r) => r.player_id).filter(Boolean))

  const teamOn = (p) => pickTeamOn(history?.get(p.player_id), date, p.team)

  const dnp = []
  const minor = []
  for (const p of players || []) {
    if (played.has(p.player_id) || !teams.has(teamOn(p))) continue
    // 那一天的軍別：一軍期間沒上場 → 未上場；二軍期間 → 二軍；註銷、未註冊都不標
    const st = statusOn(statusRows.get(p.player_id), date)
    if (st === null ? majorGuess.has(p.player_id) : st === 'MAJOR') dnp.push(p.player_id)
    else if (st === 'MINOR') minor.push(p.player_id)
  }
  return { date, registered_teams: [...teams], dnp_player_ids: dnp, minor_player_ids: minor }
}

/** { date, registered_teams, dnp_player_ids, minor_player_ids }，快取 60 秒。日期格式不對時回空結果。 */
export async function getGameDayStatus(date) {
  if (!isDate(date)) return { date, registered_teams: [], dnp_player_ids: [], minor_player_ids: [] }
  const hit = cache.get(date)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const value = await compute(date)
  cache.set(date, { at: Date.now(), value })
  return value
}
