import { withApi } from '@/lib/server/handler'
import { getSessionUserId } from '@/lib/server/auth'
import { getHomeBootstrap } from '@/lib/server/domains/leagueRead'

// 首頁一次取回：公告標題、今日賽程、（登入者）使用者與聯盟。訪客也能讀。
export const GET = withApi(async () => getHomeBootstrap(await getSessionUserId()), { label: 'home/bootstrap', fallback: '伺服器發生錯誤' })
