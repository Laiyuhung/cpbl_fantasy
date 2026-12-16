import { withApi } from '@/lib/server/handler'
import { listBoxGames } from '@/lib/server/domains/adminCpbl'

// 後台：cpbl_schedule 的全部比賽，附官網 box 頁網址與可否查看的狀態。
//   GET ?season=2026&kind=A|G|D&status=available|not_stored|upcoming|postponed|not_created&team=統一獅&from=2026-03-01&to=2026-03-31
//   回傳 { games, counts: { bySeason, byStatus }, seasons }（counts 不受篩選影響，給畫面顯示總數）
export const GET = withApi(async (request) => {
  const q = new URL(request.url).searchParams
  return listBoxGames({ season: q.get('season'), kind: q.get('kind'), status: q.get('status'), team: q.get('team'), from: q.get('from'), to: q.get('to') })
}, { access: 'siteAdmin', label: 'cpbl-box-games', fallback: '讀取比賽失敗', showRaw: true })
