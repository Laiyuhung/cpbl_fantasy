import { withApi } from '@/lib/server/handler'
import { listMembers } from '@/lib/server/domains/adminLeague'

// 後台「最終排名」頁用：某個聯盟的成員名單。只有網站管理員能呼叫。
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  return listMembers(leagueId)
}, { access: 'siteAdmin', label: 'admin league members', showRaw: true })
