import { withApi } from '@/lib/server/handler'
import { getCronHealth } from '@/lib/server/domains/adminSystem'

// 排程健康（只有網站管理員）：每個 pg_cron 排程的最後成功／失敗時間，加上 pg_net 回打網站的回應統計。
// 資料來自 cron_health／http_health 兩個 view（migration 20270128）；還沒執行時回說明訊息。規則在 domains/adminSystem。
export const dynamic = 'force-dynamic'

export const GET = withApi(() => getCronHealth(), { access: 'siteAdmin', label: 'admin/cron-health', showRaw: true })
