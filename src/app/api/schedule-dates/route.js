import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'

// 賽季每週的日期表（公開資料，建立／編輯聯盟時用來預覽賽程）。
export async function GET() {
  const { data, error } = await supabaseAdmin.from('schedule_date').select('*').order('week_id', { ascending: true })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  return NextResponse.json({ success: true, data: data || [] }, { headers: { 'Cache-Control': 'public, max-age=300' } })
}
