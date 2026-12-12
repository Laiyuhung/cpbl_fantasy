import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { RENEW_KEY } from '@/lib/server/leagueRenew'

// 續開聯盟開關（只有網站管理員能讀寫）：預設關閉，開啟後聯盟管理員才能續開已結束的聯盟（網站管理員不受限）。
// 旗標存在 system_settings 的 renew_enabled；沒有這一列＝關閉。
export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { data, error } = await supabaseAdmin.from('system_settings').select('value_bool, updated_at').eq('key', RENEW_KEY).maybeSingle()
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, enabled: data?.value_bool === true, updatedAt: data?.updated_at || null })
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
    .upsert({ key: RENEW_KEY, value_bool: enabled, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, enabled })
}
