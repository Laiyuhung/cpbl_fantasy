import { NextResponse } from 'next/server'
import { inChunks } from '@/lib/server/pagedQuery'
import supabase from '@/lib/server/supabaseAdmin'
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams'

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
export async function GET(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    const { searchParams } = new URL(request.url)
    const date = searchParams.get('date')
    const away = searchParams.get('away')
    const home = searchParams.get('home')
    const isMajorParam = searchParams.get('is_major')

    if (!date || !away || !home || isMajorParam === null) {
      return NextResponse.json({ success: false, error: '缺少必要參數' }, { status: 400 })
    }

    const isMajor = isMajorParam === 'true'
    const teamSet = new Set([away, home])

    const [battingRes, pitchingRes] = await Promise.all([
      supabase
        .from('batting_stats')
        .select('*')
        .eq('game_date', date)
        .eq('is_major', isMajor),
      supabase
        .from('pitching_stats')
        .select('*')
        .eq('game_date', date)
        .eq('is_major', isMajor),
    ])

    if (battingRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(battingRes.error, undefined, true) }, { status: 500 })
    }
    if (pitchingRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(pitchingRes.error, undefined, true) }, { status: 500 })
    }

    const battingRows = battingRes.data || []
    const pitchingRows = pitchingRes.data || []

    const playerIds = Array.from(
      new Set([
        ...battingRows.map(r => r.player_id).filter(Boolean),
        ...pitchingRows.map(r => r.player_id).filter(Boolean)
      ])
    )

    const teamByPlayerId = {}
    if (playerIds.length > 0) {
      const { data: players, error: playersError } = await inChunks(playerIds, (chunk) => supabase
        .from('player_list')
        .select('player_id, team')
        .in('player_id', chunk))

      if (playersError) {
        return NextResponse.json({ success: false, error: friendlyError(playersError, undefined, true) }, { status: 500 })
      }

      // 球員「比賽那天」所屬的球隊（轉隊後，之前的比賽仍算原球隊）
      const history = await getTeamHistory()
      ;(players || []).forEach(p => {
        teamByPlayerId[p.player_id] = teamOn(history, p.player_id, date, p.team)
      })
    }

    const toTeamKey = (row) => {
      const team = teamByPlayerId[row.player_id]
      if (teamSet.has(team)) return team
      return null
    }

    const battingByTeam = { [away]: [], [home]: [] }
    battingRows.forEach(row => {
      const team = toTeamKey(row)
      if (!team) return
      battingByTeam[team].push(row)
    })

    const pitchingByTeam = { [away]: [], [home]: [] }
    pitchingRows.forEach(row => {
      const team = toTeamKey(row)
      if (!team) return
      pitchingByTeam[team].push(row)
    })

    return NextResponse.json({
      success: true,
      batting_by_team: battingByTeam,
      pitching_by_team: pitchingByTeam,
    })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, '伺服器發生錯誤', true) }, { status: 500 })
  }
}
