import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/auth'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { friendlyError } from '@/lib/apiError'

// 一場比賽已登錄的打者／投手成績（batting_stats／pitching_stats，用賽程的 game_uuid 對應）。
//   GET /api/cpbl/game-stats?uuid=<cpbl_schedule.uuid>
//   · 給「官網逐局數據」（cpbl_game_boxscores）沒有的比賽用：模擬賽程、手動登錄的場次、舊球季
//   · 只讀資料庫
export async function GET(request) {
  try {
    const userId = await getSessionUserId()
    if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
    const uuid = new URL(request.url).searchParams.get('uuid')
    if (!uuid || !/^[0-9a-f-]{36}$/i.test(uuid)) return NextResponse.json({ success: false, error: 'uuid 格式不正確' }, { status: 400 })

    const [bat, pit] = await Promise.all([
      supabaseAdmin.from('batting_stats').select('name, team, position, at_bats, runs, hits, rbis, doubles, triples, home_runs, walks, strikeouts, stolen_bases, caught_stealing, errors').eq('game_uuid', uuid),
      supabaseAdmin.from('pitching_stats').select('name, team, position, record, innings_pitched, batters_faced, pitches_thrown, hits_allowed, home_runs_allowed, walks, strikeouts, runs_allowed, earned_runs').eq('game_uuid', uuid),
    ])
    if (bat.error) throw bat.error
    if (pit.error) throw pit.error
    if (!bat.data?.length && !pit.data?.length) {
      return NextResponse.json({ success: false, pending: true, error: '這場比賽還沒有登錄數據' }, { status: 404 })
    }
    return NextResponse.json({ success: true, batters: bat.data || [], pitchers: pit.data || [] })
  } catch (err) {
    console.error('[cpbl-game-stats] 失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取數據失敗') }, { status: 500 })
  }
}
