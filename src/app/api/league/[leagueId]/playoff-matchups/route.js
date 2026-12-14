import { NextResponse } from 'next/server'
import { requireLeagueReadable } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'

// 總覽頁的季後賽對戰圖用：依對戰 id 取回對戰比分。限定在這個聯盟內（公開聯盟的訪客也看得到這張圖）。
export async function GET(request, { params }) {
  const { leagueId } = await params
  const { errorResponse: readError } = await requireLeagueReadable(leagueId)
  if (readError) return readError
  const ids = (new URL(request.url).searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200)
  if (ids.length === 0) return NextResponse.json({ success: true, matchups: [] })

  const { data, error } = await supabaseAdmin.from('league_matchups').select('*').eq('league_id', leagueId).in('id', ids)
  if (error) return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })
  return NextResponse.json({ success: true, matchups: data || [] })
}
