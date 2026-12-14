import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 健康檢查：資料庫通不通、花多久。給外部監控（UptimeRobot 之類）或部署後手動確認用。
// 只回 ok／耗時，不回任何資料、不回錯誤細節（細節只寫進 log）。維護模式下也能呼叫（見 middleware 的白名單）。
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
  const headers = { 'Cache-Control': 'no-store' }
  if (!dbOk) return NextResponse.json({ ok: false, success: false, error: '資料庫無法連線', db: 'error', db_ms }, { status: 503, headers })
  return NextResponse.json({ ok: true, success: true, db: 'ok', db_ms, time: new Date().toISOString() }, { headers })
}
