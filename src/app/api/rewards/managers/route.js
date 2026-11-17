import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/auth'

// 資料登錄工具（bulk-insert）的玩家下拉選單。只有網站管理員能呼叫，且只回傳 id 與名稱。
// （回傳格式沿用舊頁面期待的 { id, team_name }。）
export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { data, error } = await supabaseAdmin.from('managers').select('manager_id, name').order('name', { ascending: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json((data || []).map((m) => ({ id: m.manager_id, team_name: m.name })))
}
