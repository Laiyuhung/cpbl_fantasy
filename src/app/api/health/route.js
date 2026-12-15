import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { cronOverall, criticalCronSnapshot } from '@/lib/shared/cronHealth'

// 健康檢查：資料庫通不通、花多久。給外部監控（UptimeRobot 之類）或部署後手動確認用。
// 只回 ok／耗時，不回任何資料、不回錯誤細節（細節只寫進 log）。
// cron：排程有沒有失敗（'ok'｜'degraded'｜'unknown'）；只提示、不影響 ok 與狀態碼（避免排程偶發失敗就讓監控誤報整站掛掉）。維護模式下也能呼叫（見 middleware 的白名單）。
export const dynamic = 'force-dynamic'

export async function GET() {
  const started = Date.now()
  let dbOk = false
  try {
    const { error } = await supabaseAdmin.from('system_settings').select('key').limit(1)
    if (error) console.error('[health] 資料庫檢查失敗：', error.message)
    dbOk = !error
  } catch (e) {
    console.error('[health] 資料庫檢查丟出例外：', e?.message)
  }
  const db_ms = Date.now() - started
  let cron = 'unknown' // view 還沒建立或查不到時
  let critical_crons = []
  if (dbOk) {
    try {
      let { data, error } = await supabaseAdmin.from('cron_health').select('jobname,active,last_status,last_success_at,business_last_ok')
      if (error && /business_last_ok/.test(error.message || '')) {
        ({ data, error } = await supabaseAdmin.from('cron_health').select('jobname,active,last_status,last_success_at'))
      }
      if (!error && data) {
        cron = cronOverall(data)
        critical_crons = criticalCronSnapshot(data)
      }
    } catch { /* 維持 unknown */ }
  }
  const headers = { 'Cache-Control': 'no-store' }
  if (!dbOk) return NextResponse.json({ ok: false, success: false, error: '資料庫無法連線', db: 'error', db_ms, cron, critical_crons }, { status: 503, headers })
  return NextResponse.json({ ok: true, success: true, db: 'ok', db_ms, cron, critical_crons, time: new Date().toISOString() }, { headers })
}
