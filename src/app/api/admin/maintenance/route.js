import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 維護模式開關（只有網站管理員能讀寫）。旗標存在 system_settings 的 under_maintenance。
// 開啟後，src/middleware.js 會把所有「非管理員」的請求導向 /maintenance（API 回 503）。
const KEY = 'under_maintenance'

export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { data, error } = await supabaseAdmin.from('system_settings').select('value_bool, updated_at').eq('key', KEY).maybeSingle()
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, underMaintenance: data?.value_bool === true, updatedAt: data?.updated_at || null })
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
  return NextResponse.json({ success: true, underMaintenance: enabled })
}
