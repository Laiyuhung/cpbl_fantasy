import { withApi } from '@/lib/server/handler'
import { getScrapeCredits } from '@/lib/server/domains/adminCpbl'

// 後台「數據登錄」顯示 Scrape.do 本月剩餘額度。呼叫 Scrape.do 的帳號資訊端點（不是抓取，不扣額度）。只有網站管理員。
//   GET → { success, configured, active, remaining, max }；沒設定 SCRAPE_DO_TOKEN 時 configured 為 false；Scrape.do 失敗回 502。
export const dynamic = 'force-dynamic'

export const GET = withApi(async () => getScrapeCredits(), { access: 'siteAdmin', label: 'stats-entry/scrape-credits', showRaw: true })
