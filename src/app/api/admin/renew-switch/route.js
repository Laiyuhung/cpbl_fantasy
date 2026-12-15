import { NextResponse } from 'next/server'
import { readFlag, setFlag } from '@/lib/server/systemFlags'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 續開聯盟開關（只有網站管理員能讀寫）：預設關閉，開啟後聯盟管理員才能續開已結束的聯盟（網站管理員不受限）。
// 旗標存在 system_settings 的 renew_enabled；沒有這一列＝關閉。
export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { value, updatedAt, error } = await readFlag('renew')
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, enabled: value, updatedAt })
}

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { enabled } = await request.json().catch(() => ({}))
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ success: false, error: 'enabled 必須是 true 或 false' }, { status: 400 })
  }
  const { error } = await setFlag('renew', enabled)
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, enabled })
}
