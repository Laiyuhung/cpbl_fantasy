import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { clearTestLeagueCache } from '@/lib/server/testData'

// 後台：把某個聯盟標成／取消「測試聯盟」。
//   POST { is_test: boolean }
//   測試聯盟：不計入球員持有率、不出現在公開聯盟列表、不能公開加入；模擬賽季的假資料只有測試聯盟與網站管理員看得到。
export async function POST(request, { params }) {
  const auth = await requireSiteAdmin()
  if (auth.errorResponse) return auth.errorResponse
  const { leagueId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(leagueId || '')) return NextResponse.json({ success: false, error: '聯盟編號格式不正確' }, { status: 400 })
  const body = await request.json().catch(() => ({}))
  if (typeof body.is_test !== 'boolean') return NextResponse.json({ success: false, error: '缺少 is_test' }, { status: 400 })

  const { data: lg } = await supabaseAdmin.from('league_settings').select('league_id').eq('league_id', leagueId).maybeSingle()
  if (!lg) return NextResponse.json({ success: false, error: '找不到這個聯盟' }, { status: 404 })

  const { error } = body.is_test
    ? await supabaseAdmin.from('test_league').upsert({ league_id: leagueId }, { onConflict: 'league_id' })
    : await supabaseAdmin.from('test_league').delete().eq('league_id', leagueId)
  if (error) return NextResponse.json({ success: false, error: '更新失敗，請稍後再試' }, { status: 500 })
  clearTestLeagueCache()
  return NextResponse.json({ success: true, is_test: body.is_test })
}
