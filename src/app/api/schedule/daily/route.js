// /app/api/schedule/daily/route.js
import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'
import { friendlyError } from '@/lib/apiError'
import { viewerSeesTestData, withoutSimSchedule } from '@/lib/testData'

export async function GET(req) {
  const { searchParams } = new URL(req.url)
  const date = searchParams.get('date')

  if (!date) {
    return NextResponse.json({ error: '缺少日期' }, { status: 400 })
  }

  let q = supabase
    .from('cpbl_schedule')
    .select('*')
    .eq('date', date)
    .order('time', { ascending: true })
  // 模擬賽季的假賽程只有測試聯盟（帶 league_id）與網站管理員看得到
  if (!(await viewerSeesTestData(searchParams.get('league_id')))) q = withoutSimSchedule(q)
  const { data, error } = await q

  if (error) {
    return NextResponse.json({ error: friendlyError(error) }, { status: 500 })
  }

  return NextResponse.json(data)
}
