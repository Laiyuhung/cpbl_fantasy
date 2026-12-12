import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import { loadAllGames, decorateGames, loadStored } from '@/lib/server/cpblBoxGames'
import { friendlyError } from '@/lib/shared/apiError'

// 後台：cpbl_schedule 的全部比賽，附官網 box 頁網址與可否查看的狀態。
//   GET ?season=2026&kind=A|G|D&status=available|not_stored|upcoming|postponed|not_created&team=統一獅&from=2026-03-01&to=2026-03-31
//   回傳 { games, counts: { bySeason, byStatus }, seasons }（counts 不受篩選影響，給畫面顯示總數）
export async function GET(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const q = new URL(request.url).searchParams
    const all = decorateGames(await loadAllGames(), await loadStored())
    const season = q.get('season') ? Number(q.get('season')) : null
    const kind = q.get('kind')
    const status = q.get('status')
    const team = q.get('team')
    const from = q.get('from'), to = q.get('to')
    const games = all.filter((g) =>
      (!season || g.season === season) && (!kind || g.kindCode === kind) && (!status || g.status === status) &&
      (!team || g.home === team || g.away === team) && (!from || g.date >= from) && (!to || g.date <= to))

    const bySeason = {}, byStatus = {}
    for (const g of all) {
      const s = (bySeason[g.season] ||= { total: 0, A: 0, G: 0, D: 0 })
      s.total++; s[g.kindCode]++
      byStatus[g.status] = (byStatus[g.status] || 0) + 1
    }
    return NextResponse.json({ success: true, total: games.length, seasons: Object.keys(bySeason).map(Number).sort(), counts: { bySeason, byStatus }, games })
  } catch (err) {
    console.error('[cpbl-box-games] 失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取比賽失敗', true) }, { status: 500 })
  }
}
