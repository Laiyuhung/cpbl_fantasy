import { withApi } from '@/lib/server/handler'
import { getCronRuns } from '@/lib/server/domains/adminSystem'

// 單一排程最近幾次的執行紀錄（只有網站管理員）：?job=排程名稱&limit=20（上限 50）。
// 資料來自 cron_recent_runs 函式（migration 20270161）；還沒執行時回說明訊息。規則在 domains/adminSystem。
export const dynamic = 'force-dynamic'

export const GET = withApi(async (request) => {
  const params = new URL(request.url).searchParams
  return getCronRuns(params.get('job'), params.get('limit'))
}, { access: 'siteAdmin', label: 'admin/cron-health/runs', showRaw: true })
