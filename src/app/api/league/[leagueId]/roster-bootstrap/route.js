import { withApi } from '@/lib/server/handler'
import { getRosterBootstrap } from '@/lib/server/domains/leagueRead'

// 陣容頁一次取回。必須是這個聯盟的成員（或網站管理員）（#70）。
//   ?slim=1：精簡版（不含球員總表與整季異動紀錄，/roster 頁用）
//   ?date=YYYY-MM-DD：指定日期（必須落在聯盟賽程範圍內，否則用預設日期）
export const GET = withApi(async (request, { params }, { userId }) => {
  const { searchParams } = new URL(request.url)
  return getRosterBootstrap((await params).leagueId, userId, {
    slim: searchParams.get('slim') === '1',
    date: searchParams.get('date'),
  })
}, { access: 'leagueMember', label: 'roster-bootstrap', fallback: '伺服器發生錯誤' })
