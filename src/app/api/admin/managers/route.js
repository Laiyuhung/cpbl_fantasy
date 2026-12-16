import { withApi } from '@/lib/server/handler'
import { listManagers } from '@/lib/server/domains/adminLeague'

// 後台玩家監控（只有網站管理員）：全部玩家的信箱驗證狀態與摘要
export const GET = withApi(async () => listManagers(), { access: 'siteAdmin', label: 'Admin managers error', fallback: '伺服器發生錯誤' })
