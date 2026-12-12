import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 後台「最終排名」頁用：某個聯盟的成員名單。只有網站管理員能呼叫。
export async function GET(_request, { params }) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { leagueId } = await params

  const { data, error } = await supabaseAdmin
    .from('league_members')
    .select('manager_id, nickname, role, managers(name)')
    .eq('league_id', leagueId)
    .order('joined_at', { ascending: true })
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, members: data || [] })
}
