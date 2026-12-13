import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
// GET - 取得某一天各場比賽、各隊的登錄狀態（唯讀視圖 stats_entry_log）
export async function GET(req) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    const { searchParams } = new URL(req.url)
    const date = searchParams.get('date')
    
    if (!date) {
      return NextResponse.json({ success: false, error: '請提供日期' }, { status: 400 })
    }

    // Get game UUIDs for the date first
    const { data: games, error: gamesError } = await supabase
      .from('cpbl_schedule')
      .select('uuid')
      .eq('date', date)

    if (gamesError) {
      return NextResponse.json({ success: false, error: friendlyError(gamesError, undefined, true) }, { status: 500 })
    }

    const gameUuids = games.map(g => g.uuid)
    
    if (gameUuids.length === 0) {
      return NextResponse.json({ success: true, data: [] })
    }

    // Get entry log for those games
    const { data, error } = await supabase
      .from('stats_entry_log')
      .select('*')
      .in('game_uuid', gameUuids)

    if (error) {
      return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
    }

    return NextResponse.json({ success: true, data })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}

// 登錄狀態（哪場比賽哪一隊登錄過）現在是從數據本身推算的唯讀視圖 stats_entry_log
// （見 supabase/migrations/20261217_stats_entry_log_from_stats.sql）：數據寫入時帶 game_uuid、team 就算登錄，
// 不能也不需要另外寫入，所以這裡沒有 POST。
export async function POST() {
  return NextResponse.json({ success: false, error: '登錄狀態改由數據本身推算，請直接登錄數據（帶 game_uuid、team）' }, { status: 410 })
}
