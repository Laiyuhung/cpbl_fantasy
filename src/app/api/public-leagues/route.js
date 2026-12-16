import { withApi } from '@/lib/server/handler'
import { listPublicLeagues } from '@/lib/server/domains/leagueRead'

// 可以公開加入的聯盟列表（不需要登入）。
export const GET = withApi(() => listPublicLeagues(), { label: 'public-leagues', fallback: '發生未預期的錯誤' })
