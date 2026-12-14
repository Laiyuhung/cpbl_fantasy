import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'
import { testDataFilters } from '@/lib/server/testData'
import { safeTeamName, isIsoDate } from '@/lib/shared/queryInput'

export async function POST(req) {
  const { team: rawTeam, date } = await req.json().catch(() => ({}))

  if (!rawTeam || !date) {
    return NextResponse.json({ success: false, error: '缺少 team 或 date' }, { status: 400 })
  }
  const team = safeTeamName(rawTeam)
  if (!team || !isIsoDate(date)) {
    return NextResponse.json({ success: false, error: 'team 或 date 格式不正確' }, { status: 400 })
  }

  const tdf = await testDataFilters()
  const { data, error } = await tdf.sched(supabase.from('cpbl_schedule').select('*').eq('date', date).or(`home.eq.${team},away.eq.${team}`))

  if (error) return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })

  if (!data || data.length === 0) {
    return NextResponse.json({ success: true, info: 'No game' })
  }

  const game = data[0]
  const isPostponed = game.is_postponed
  const timeOrPPD = isPostponed ? 'PPD' : game.time

  let info = ''
  if (game.home === team) {
    info = `${timeOrPPD} vs ${game.away}`
  } else {
    info = `${timeOrPPD} @ ${game.home}`
  }


  return NextResponse.json({ success: true, ...game, info })
}
