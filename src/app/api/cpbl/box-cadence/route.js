import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'
import { loadConfig, planNow } from '@/lib/server/cpblLiveSync'
import { friendlyError } from '@/lib/shared/apiError'

// 「即時數據」模式的前端抓取節奏：和後台爬官網的頻率一致（賽前 5／比賽中 3／賽後 5／卡住 15 分鐘，設定在 /admin/live-sync）。
// 同一時間有好幾場比賽在不同階段時，取「間隔最小」的那個（例如一場賽前＋一場比賽中 → 3 分鐘）。
// 只讀資料庫，不碰官網。回傳：
//   active       現在有沒有正在同步的比賽
//   phase        目前最急的階段（live／pre／post／stalled／minor；沒有時 waiting／idle／off）
//   intervalSec  前端該多久重抓一次（沒有進行中的比賽時為 null）
//   wakeAt       沒有進行中的比賽時，下一場進入賽前窗口的時間（前端只設一個計時器在那時醒來，期間完全不問）；沒有下一場或同步關閉時為 null
//   nextAt       進行中比賽裡最早的下一次爬取時間（前端據此對齊，爬完馬上抓）
//   fetchedAt    資料庫最近一次爬到資料的時間（有變才重抓畫面）
const ACTIVE = new Set(['pre', 'live', 'post', 'stalled', 'minor'])
const PHASE_ORDER = ['live', 'pre', 'post', 'stalled', 'minor']

export async function GET() {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  try {
    const now = new Date()
    const cfg = await loadConfig(supabase)
    const plans = await planNow(supabase, cfg, now)
    const fetchedAt = plans.reduce((m, p) => (p.row?.fetched_at && p.row.fetched_at > m ? p.row.fetched_at : m), '') || null
    const active = plans.filter((p) => ACTIVE.has(p.phase))

    let body
    if (!cfg.enabled) {
      body = { active: false, phase: 'off', intervalSec: null, wakeAt: null }
    } else if (active.length) {
      const intervalMin = Math.min(...active.map((p) => p.intervalMin))
      const phase = PHASE_ORDER.find((ph) => active.some((p) => p.phase === ph)) || active[0].phase
      const nextAt = active.map((p) => p.nextAt).filter(Boolean).sort()[0] || null
      body = { active: true, phase, intervalSec: intervalMin * 60, nextAt }
    } else {
      const waiting = plans.filter((p) => p.phase === 'waiting' && p.nextAt).map((p) => Date.parse(p.nextAt)).sort((a, b) => a - b)[0]
      body = { active: false, phase: waiting ? 'waiting' : 'idle', intervalSec: null, wakeAt: waiting ? new Date(waiting).toISOString() : null }
    }
    return NextResponse.json({ success: true, ...body, fetchedAt }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[cpbl/box-cadence]', error)
    return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })
  }
}
