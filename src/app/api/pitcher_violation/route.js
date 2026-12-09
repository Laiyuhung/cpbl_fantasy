import supabase from '@/lib/supabaseServer'

import { requireSiteAdmin } from '@/lib/auth'
import { friendlyError } from '@/lib/apiError'
// GET: 取得所有違規紀錄（含隊名）
export async function GET(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  const { data, error } = await supabase
    .from('pitcher_violation')
    .select('id, week, manager_id')
    .order('week', { ascending: true })
    .order('manager_id', { ascending: true })

  // 這個功能的資料表（pitcher_violation）在資料庫裡不存在時，回傳空清單，不要讓資料登錄頁整頁報錯
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message || '')) return Response.json([])
    return Response.json({ error: friendlyError(error) }, { status: 500 })
  }
  return Response.json(data)
}

// POST: 新增違規紀錄 { week, manager_id }
export async function POST(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  const body = await request.json()
  const { week, manager_id } = body
  if (!week || !manager_id) {
    return Response.json({ error: '缺少週次或玩家編號' }, { status: 400 })
  }
  const { error } = await supabase
    .from('pitcher_violation')
    .insert([{ week, manager_id }])
  if (error) return Response.json({ error: friendlyError(error) }, { status: 500 })
  return Response.json({ success: true })
}
