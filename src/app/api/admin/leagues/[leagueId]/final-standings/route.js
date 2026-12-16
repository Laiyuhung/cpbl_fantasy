import { withApi } from '@/lib/server/handler'
import { getFinalStandings, setFinalStandings } from '@/lib/server/domains/adminLeague'

// 某個聯盟的最終名次。只有這個聯盟的管理員或共同管理員（網站管理員不是聯盟管理員時也不行，和遷移前相同）。
//   GET  → { standings }
//   POST { standings: [{ manager_id, rank }] } → 整份取代，回 { finalStandings, message }
export const GET = withApi(async (_request, { params }) => {
  const { leagueId } = await params
  return getFinalStandings(leagueId)
}, { access: 'leagueAdmin', label: 'admin final-standings GET', fallback: '發生未預期的錯誤' })

export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  return setFinalStandings(leagueId, await request.json())
}, { access: 'leagueAdmin', label: 'admin final-standings POST', fallback: '發生未預期的錯誤' })
