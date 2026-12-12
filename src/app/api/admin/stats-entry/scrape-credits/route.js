import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'

// 後台「數據登錄」顯示 Scrape.do 本月剩餘額度。呼叫 Scrape.do 的帳號資訊端點（不是抓取，不扣額度）。
//   GET → { success, configured, remaining, max, concurrent }；沒設定 SCRAPE_DO_TOKEN 時 configured 為 false。
export const dynamic = 'force-dynamic'

export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const token = process.env.SCRAPE_DO_TOKEN
  if (!token) return NextResponse.json({ success: true, configured: false })
  try {
    const res = await fetch(`https://api.scrape.do/info?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) return NextResponse.json({ success: false, error: `Scrape.do 回應 ${res.status}` }, { status: 502 })
    const j = await res.json()
    return NextResponse.json({
      success: true,
      configured: true,
      active: j.IsActive !== false,
      remaining: j.RemainingMonthlyRequest ?? null,
      max: j.MaxMonthlyRequest ?? null,
    })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 502 })
  }
}
