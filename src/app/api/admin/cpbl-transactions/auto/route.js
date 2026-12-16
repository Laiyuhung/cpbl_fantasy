import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { buildTransStatus, setTransAutoEnabled, runTransTick } from '@/lib/server/domains/adminCpbl'

// 升降登錄自動抓取（只有網站管理員）：
//   GET                          → 開關、窗口設定、上次抓取、接下來要不要抓、最近幾次結果、Scrape.do 剩餘額度
//   POST { enabled: true|false } → 開關
//   POST { action: 'run', apply: false|true } → 立刻抓一次（手動，不看開關與時間窗口）：apply=false 只預覽「會登錄哪些」，apply=true 才寫入資料庫。每次扣 Scrape.do 額度。
export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    return NextResponse.json({ success: true, ...(await buildTransStatus(supabaseAdmin)) })
  } catch (e) {
    return NextResponse.json({ success: false, error: friendlyError(e, '讀取狀態失敗', true) }, { status: 500 })
  }
}

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const body = await request.json().catch(() => ({}))
    if (typeof body.enabled === 'boolean') {
      await setTransAutoEnabled(supabaseAdmin, body.enabled)
      return NextResponse.json({ success: true, enabled: body.enabled })
    }
    if (body.action === 'run') {
      const result = await runTransTick(supabaseAdmin, { trigger: 'manual', force: true, apply: body.apply === true })
      return NextResponse.json({ success: result.status !== 'error', ...result })
    }
    return NextResponse.json({ success: false, error: '不支援的動作' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ success: false, error: friendlyError(e, '處理失敗', true) }, { status: 500 })
  }
}
