import { withApi } from '@/lib/server/handler'
import { getDraftTimeline } from '@/lib/server/domains/draft'

// 建立／編輯聯盟時看選秀時程用：要先登入（不涉及特定聯盟的私有資料）。?proposedTime=&excludeLeagueId=
export const GET = withApi(async (request) => {
  const sp = new URL(request.url).searchParams
  return getDraftTimeline({ proposedTime: sp.get('proposedTime'), excludeLeagueId: sp.get('excludeLeagueId') })
}, { access: 'session', label: 'draft-timeline', fallback: '伺服器發生錯誤' })
