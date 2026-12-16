import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { loadAllGames, decorateGames, loadIngestSummary } from '@/lib/server/cpblBoxGames'
import { manualIngest } from '@/lib/server/cpblIngest'
import { friendlyError } from '@/lib/shared/apiError'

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
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取寫入狀況失敗', true) }, { status: 500 })
  }
}

// 手動抓取（後台按鈕）：一次一場。
//   POST { mode: 'next' }                       補歷史佇列的下一場
//   POST { season, kindCode, gameNo }           指定場次（已抓過的會重新抓）
//   force: true                                 官網暫停期間仍然硬試
//   · 只有網站管理員；連按太快（8 秒內）回 429；官網暫停中回 409（要 force 才硬試）
//   · 會真的去官網抓（2 個請求），所以才有上面的保護
export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const body = await request.json().catch(() => ({}))
    const { status, ...result } = await manualIngest(supabaseAdmin, body, { usageSource: 'admin_box_ingest' })
    return NextResponse.json({ success: result.outcome === 'ok' || result.outcome === 'nothing', ...result }, { status })
  } catch (err) {
    console.error('[cpbl-box-manual] 失敗：', err)
    return NextResponse.json({ success: false, outcome: 'error', message: friendlyError(err, '手動抓取失敗', true) }, { status: 500 })
  }
}
