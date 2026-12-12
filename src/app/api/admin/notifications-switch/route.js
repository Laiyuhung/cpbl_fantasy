import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 通知總開關（只有網站管理員能讀寫）：關閉後【所有人】都不會再收到新通知（站內與推播）。
// 旗標存在 system_settings 的 notifications_enabled；沒有這一列＝開啟。實際擋通知的是資料庫的 notify_one()／notify_push_tick()。
const KEY = 'notifications_enabled'

export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { data, error } = await supabaseAdmin.from('system_settings').select('value_bool, updated_at').eq('key', KEY).maybeSingle()
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, enabled: data?.value_bool !== false, updatedAt: data?.updated_at || null })
}

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { enabled } = await request.json().catch(() => ({}))
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ success: false, error: 'enabled 必須是 true 或 false' }, { status: 400 })
  }
  const { error } = await supabaseAdmin
    .from('system_settings')
    .upsert({ key: KEY, value_bool: enabled, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, enabled })
}
