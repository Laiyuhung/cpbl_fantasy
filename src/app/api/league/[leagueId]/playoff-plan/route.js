import { NextResponse } from 'next/server'
import { requireLeagueMember } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 季後賽＋排名賽對戰圖資料（資料庫函式 playoff_plan：就算還沒開打也有完整賽程）。
export async function GET(request, { params }) {
  const { leagueId } = await params
  const { errorResponse: authError } = await requireLeagueMember(leagueId)
  if (authError) return authError

  const { data, error } = await supabaseAdmin.rpc('playoff_plan', { p_league: leagueId })
  if (error) {
    console.error('[playoff-plan] rpc error:', error)
    return NextResponse.json({ success: false, error: '讀取季後賽對戰圖失敗' }, { status: 500 })
  }
  return NextResponse.json({ success: true, plan: data })
}
