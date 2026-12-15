import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'
import { cronJobStatus } from '@/lib/shared/cronHealth'

// 排程健康（只有網站管理員）：每個 pg_cron 排程的最後成功／失敗時間，加上 pg_net 回打網站的回應統計。
// 資料來自 cron_health／http_health 兩個 view（migration 20270128）；還沒執行時回說明訊息。
export const dynamic = 'force-dynamic'

export async function GET() {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse

  const [jobsRes, httpRes] = await Promise.all([
    supabaseAdmin.from('cron_health').select('*').order('jobname'),
    supabaseAdmin.from('http_health').select('*').maybeSingle(),
  ])
  if (jobsRes.error) {
    const missing = /cron_health|does not exist|schema cache/i.test(jobsRes.error.message || '')
    return NextResponse.json(
      { success: false, error: missing ? '資料庫還沒更新，需先執行 supabase/migrations/20270128_cron_health.sql。' : friendlyError(jobsRes.error, undefined, true) },
      { status: 500 },
    )
  }
  const jobs = (jobsRes.data || []).map((j) => ({ ...j, status: cronJobStatus(j) }))
  return NextResponse.json({ success: true, jobs, http: httpRes.error ? null : httpRes.data, now: new Date().toISOString() })
}
