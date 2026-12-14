import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 某一天的先發名單：打序（player_id → 棒次）、有公布名單的球隊、先發投手。
// /api/starting-status 與 /api/league/[id]/roster-bootstrap 共用，出錯時丟出原始錯誤（由呼叫端 friendlyError）。
export async function loadStartingStatus(date) {
  const [lineupRes, pitcherRes] = await Promise.all([
    supabaseAdmin.from('starting_lineup').select('team, player_id, batting_no').eq('date', date),
    supabaseAdmin.from('starting_pitcher').select('player_id').eq('date', date),
  ])
  if (lineupRes.error) throw lineupRes.error
  if (pitcherRes.error) throw pitcherRes.error

  const lineupByPlayerId = {}
  const lineupTeams = new Set()
  for (const row of lineupRes.data || []) {
    if (row.team) lineupTeams.add(row.team)
    if (row.player_id && row.batting_no != null) lineupByPlayerId[String(row.player_id)] = Number(row.batting_no)
  }
  const pitcherPlayerIds = (pitcherRes.data || []).map((row) => String(row.player_id)).filter(Boolean)

  return {
    lineup_by_player_id: lineupByPlayerId,
    lineup_teams: Array.from(lineupTeams),
    pitcher_player_ids: pitcherPlayerIds,
  }
}
