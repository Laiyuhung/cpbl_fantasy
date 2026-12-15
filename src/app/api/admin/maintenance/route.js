import { NextResponse } from 'next/server'
import { readFlag, setFlag } from '@/lib/server/systemFlags'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 維護模式開關（只有網站管理員能讀寫）。旗標存在 system_settings 的 under_maintenance。
// 開啟後，src/middleware.js 會把所有「非管理員」的請求導向 /maintenance（API 回 503）。

export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { value, updatedAt, error } = await readFlag('maintenance')
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, underMaintenance: value, updatedAt })
}

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const { enabled } = await request.json().catch(() => ({}))
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ success: false, error: 'enabled 必須是 true 或 false' }, { status: 400 })
  }
  const { error } = await setFlag('maintenance', enabled)
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  return NextResponse.json({ success: true, underMaintenance: enabled })
}
