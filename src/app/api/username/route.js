import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import supabase from '@/lib/server/supabaseAdmin'
import { withTiming } from '@/lib/server/handler'

async function getUsernamePayload() {
  const user_id = await getSessionUserId()

  if (!user_id) {
    return Response.json({ success: false, error: '未登入' }, { status: 401 })
  }

  const [managerRes, adminCheck] = await Promise.all([
    supabase
      .from('managers')
      .select('name, email_verified, must_change_password')
      .eq('manager_id', user_id)
      .single(),
    isSiteAdmin(user_id).then((v) => ({ v }), (error) => ({ error })),
  ])

  const { data, error } = managerRes

  if (error || !data) {
    return Response.json({ success: false, error: '找不到帳號' }, { status: 404 })
  }

  if (adminCheck.error) {
    return Response.json({ success: false, error: '權限檢查失敗' }, { status: 500 })
  }

  const is_admin = adminCheck.v

  return Response.json({ success: true,
    name: data.name,
    email_verified: data.email_verified,
    must_change_password: Boolean(data.must_change_password),
    is_admin,
    isAdmin: is_admin,
  })
}

async function handleGet() {
  return getUsernamePayload()
}

export async function POST() {
  return getUsernamePayload()
}

export const GET = withTiming(handleGet)
