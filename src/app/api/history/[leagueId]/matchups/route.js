import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { fetchAll, requireHistoryLeague } from '@/lib/server/history'
import { friendlyError } from '@/lib/shared/apiError'

// 歷史聯盟的對戰。
//   不帶 week：整季所有對戰的比分（輕量，給週次列表與對戰總覽用）
//   帶 week：那一週的對戰，每場附上各類別的兩隊數值、誰贏、各得幾分（已封存的固定資料，不再即時計算）
const COLS = 'id, week_number, week_type, start_date, end_date, manager_id_a, score_a, manager_id_b, score_b, winner_manager_id, is_tie, tie_categories_count'

export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const access = await requireHistoryLeague(leagueId)
    if (access.errorResponse) return access.errorResponse
    const weekParam = new URL(request.url).searchParams.get('week')

    if (!weekParam) {
      const rows = await fetchAll(() => supabaseAdmin.from('league_matchups').select(COLS).eq('league_id', leagueId).order('week_number').order('id'))
      return NextResponse.json({ success: true, matchups: rows })
    }

    const week = Number(weekParam)
    if (!Number.isInteger(week) || week < 1) return NextResponse.json({ success: false, error: 'week 格式不正確' }, { status: 400 })
    const [{ data: matchups, error }, catRes] = await Promise.all([
      supabaseAdmin.from('league_matchups').select(COLS).eq('league_id', leagueId).eq('week_number', week).order('id'),
      supabaseAdmin.from('archived_matchup_categories')
        .select('matchup_id, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b')
        .eq('league_id', leagueId).eq('week_number', week).order('sort_order', { ascending: true }),
    ])
    if (error) throw error
    const available = !catRes.error // 封存前（資料表還不存在）沒有各類別的固定資料
    const byMatchup = {}
    for (const r of catRes.data || []) (byMatchup[r.matchup_id] ||= []).push(r)
    return NextResponse.json({
      success: true,
      categories_available: available,
      matchups: (matchups || []).map((m) => ({ ...m, categories: byMatchup[m.id] || [] })),
    })
  } catch (err) {
    console.error('[history] 對戰失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取對戰失敗') }, { status: 500 })
  }
}
