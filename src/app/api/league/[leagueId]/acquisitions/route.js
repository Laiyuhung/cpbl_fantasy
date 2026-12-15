import { withApi } from '@/lib/server/handler'
import { getAcquisitionSummary } from '@/lib/server/domains/roster'

// 加人次數摘要（本週用量與上限）。?manager_id=
export const GET = withApi(async (request, { params }) => {
  const summary = await getAcquisitionSummary((await params).leagueId, new URL(request.url).searchParams.get('manager_id'))
  return Response.json(summary, { headers: { 'Cache-Control': 'no-store' } })
}, { access: 'leagueMember', label: 'league/acquisitions', fallback: '伺服器發生錯誤' })
