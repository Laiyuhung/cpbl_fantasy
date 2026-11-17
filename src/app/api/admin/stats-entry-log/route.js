import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'

import { requireSiteAdmin } from '@/lib/auth'
// GET - fetch entry log for a date
export async function GET(req) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    const { searchParams } = new URL(req.url)
    const date = searchParams.get('date')
    
    if (!date) {
      return NextResponse.json({ error: 'Date is required' }, { status: 400 })
    }

    // Get game UUIDs for the date first
    const { data: games, error: gamesError } = await supabase
      .from('cpbl_schedule_2026')
      .select('uuid')
      .eq('date', date)

    if (gamesError) {
      return NextResponse.json({ error: gamesError.message }, { status: 500 })
    }

    const gameUuids = games.map(g => g.uuid)
    
    if (gameUuids.length === 0) {
      return NextResponse.json({ success: true, data: [] })
    }

    // Get entry log for those games
    const { data, error } = await supabase
      .from('stats_entry_log_2026')
      .select('*')
      .in('game_uuid', gameUuids)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, data })
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}

// POST - add entry to log
export async function POST(req) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    const { game_uuid, team } = await req.json()
    
    if (!game_uuid || !team) {
      return NextResponse.json({ error: 'game_uuid and team are required' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('stats_entry_log_2026')
      .upsert({ game_uuid, team }, { onConflict: 'game_uuid,team' })
      .select()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, data })
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
