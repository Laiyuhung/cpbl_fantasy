import { requireSelf } from '@/lib/auth'
import supabase from '@/lib/supabaseServer'

// 注意：managers 表的主鍵欄位是 manager_id，不是 id；也沒有 account / team_name 欄位。
export async function POST(req) {
  const { id, user_id } = await req.json()
  const managerId = user_id ?? id
  const { errorResponse: authError } = await requireSelf(managerId)
  if (authError) return authError
  if (!managerId) {
    return Response.json({ error: 'missing id' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('managers')
    .select('manager_id, name, email_address, must_change_password')
    .eq('manager_id', managerId)
    .maybeSingle()

  if (error) return Response.json({ error: error.message }, { status: 500 })
  if (!data) return Response.json({ error: '使用者不存在' }, { status: 404 })
  return Response.json(data)
}
