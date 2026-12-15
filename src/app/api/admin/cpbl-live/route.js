import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { buildStatus, validateConfig, runLiveTick } from '@/lib/server/cpblLiveSync'
import { friendlyError } from '@/lib/shared/apiError'
import { fail } from '@/lib/server/handler'

// 後台「即時同步監控」。只有網站管理員。
//   GET   → 設定、每場比賽的階段與下次抓取時間、本月用量、官網斷路器、最近的執行紀錄（只讀資料庫，不打官網）
//   PUT   → 更新設定（部分欄位即可）：{ enabled, pre_minutes, pre_interval_min, live_interval_min, post_interval_min, post_minutes, include_minor, max_games_per_run, monthly_credit_cap, min_remaining_credits }
//   POST  → { action: 'dry' }          試算這一刻會抓哪幾場（不打官網、不扣額度）
//           { action: 'run' }          立刻執行一輪（會扣 credits；不看總開關，其他安全閥照常）
//           { action: 'clear_block' }  手動解除官網斷路器
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const serverError = (err, fallback) => fail(500, friendlyError(err, fallback, true))

export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    return NextResponse.json({ success: true, ...(await buildStatus(supabaseAdmin)) })
  } catch (err) {
    console.error('[admin/cpbl-live GET]', err)
    return serverError(err, '讀取即時同步狀態失敗')
  }
}

export async function PUT(request) {
  const { userId, errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '請求內容格式不正確' }, { status: 400 }) }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: '請求內容格式不正確' }, { status: 400 })
  const { value, error } = validateConfig(body)
  if (error) return NextResponse.json({ success: false, error }, { status: 400 })
  if (!Object.keys(value).length) return NextResponse.json({ success: false, error: '沒有要更新的設定' }, { status: 400 })
  try {
    const { error: upErr } = await supabaseAdmin.from('cpbl_live_config').upsert({ id: 1, ...value, updated_at: new Date().toISOString(), updated_by: userId })
    if (upErr) throw upErr
    return NextResponse.json({ success: true, ...(await buildStatus(supabaseAdmin)) })
  } catch (err) {
    console.error('[admin/cpbl-live PUT]', err)
    return serverError(err, '儲存設定失敗')
  }
}

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '請求內容格式不正確' }, { status: 400 }) }
  try {
    if (body?.action === 'dry') return NextResponse.json({ success: true, result: await runLiveTick(supabaseAdmin, { trigger: 'manual', dryRun: true }) })
    if (body?.action === 'run') {
      const result = await runLiveTick(supabaseAdmin, { trigger: 'manual' })
      return NextResponse.json({ success: result.status !== 'error', result })
    }
    if (body?.action === 'clear_block') {
      const { error } = await supabaseAdmin.from('cpbl_scrape_state').update({ blocked_until: null, updated_at: new Date().toISOString() }).eq('key', 'box')
      if (error) throw error
      return NextResponse.json({ success: true })
    }
    return NextResponse.json({ success: false, error: '不認得的操作' }, { status: 400 })
  } catch (err) {
    console.error('[admin/cpbl-live POST]', err)
    return serverError(err, '操作失敗')
  }
}
