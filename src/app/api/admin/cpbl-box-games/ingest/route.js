import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/auth'
import { loadAllGames, decorateGames, loadIngestSummary } from '@/lib/cpblBoxGames'

// 後台：官網比賽數據「寫入資料庫」的狀況（已寫入幾場／還剩幾場、進行中、最近寫入、失敗清單、官網斷路器）。
//   頁面每 30 秒呼叫一次；只讀資料庫，不會打官網。
export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const summary = await loadIngestSummary(decorateGames(await loadAllGames()))
    return NextResponse.json({ success: true, ...summary })
  } catch (err) {
    console.error('[cpbl-box-ingest] 失敗：', err)
    return NextResponse.json({ success: false, error: err?.message || '讀取寫入狀況失敗' }, { status: 500 })
  }
}
