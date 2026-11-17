import { getSessionUserId } from '@/lib/auth'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { sendTradeNotificationEmail } from '@/lib/email'

// 僅限管理員使用：這個端點能用站方信箱寄出任意內容，不可對外開放
export async function POST(req) {
  const userId = await getSessionUserId()
  if (!userId) {
    return Response.json({ error: '請先登入' }, { status: 401 })
  }

  const { data: admin } = await supabaseAdmin
    .from('admin')
    .select('manager_id')
    .eq('manager_id', userId)
    .maybeSingle()

  if (!admin) {
    return Response.json({ error: '沒有權限' }, { status: 403 })
  }

  const { to, subject, html } = await req.json()

  if (!to || !subject || !html) {
    return Response.json({ error: '缺少必要欄位' }, { status: 400 })
  }

  try {
    const result = await sendTradeNotificationEmail(to, subject, html)
    return Response.json({ success: true, info: result })
  } catch (err) {
    console.error('Email 發送失敗:', err)
    return Response.json({ error: 'Email 發送失敗' }, { status: 500 })
  }
}
