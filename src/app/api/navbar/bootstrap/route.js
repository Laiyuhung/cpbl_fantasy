import { withApi } from '@/lib/server/handler'
import { getSessionUserId } from '@/lib/server/auth'
import { getNavbarBootstrap } from '@/lib/server/domains/leagueRead'

// 導覽列一次取回：使用者、聯盟（精簡版）、建立聯盟按鈕狀態。訪客也能讀。
export const GET = withApi(async () => getNavbarBootstrap(await getSessionUserId()), { label: 'navbar/bootstrap', fallback: '伺服器發生錯誤' })
