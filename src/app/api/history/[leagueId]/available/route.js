import { withApi } from '@/lib/server/handler'
import { getHistoryAvailability } from '@/lib/server/domains/standings'

// 這個聯盟有沒有歷史頁可以看（給聯盟頁的「查看歷史」按鈕用，很輕量）。
// 沒登入、不是成員、還不是歷史聯盟，都回 available: false（不顯示按鈕即可，不用當成錯誤），所以是公開的。
export const GET = withApi(
  async (_request, { params }) => getHistoryAvailability((await params).leagueId),
  { access: 'public', label: 'history 是否有歷史頁' },
)
