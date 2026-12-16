import { withApi } from '@/lib/server/handler'
import { previewTransfer, transferManager } from '@/lib/server/domains/adminLeague'

// 移轉隊伍（把某位成員的隊伍交給另一位玩家）。只有這個聯盟的管理員或共同管理員
// （網站管理員不是聯盟管理員時也不行）；規則在 domains/adminLeague：
//   · 副管理員的隊伍只有管理員能移轉
//   · 新玩家必須在這個聯盟有待處理的邀請或加入申請，否則只有網站管理員能執行（#175）；預覽也只回這些人的名稱
//   GET  ?old_manager_id=…&new_manager_id=… → 預覽兩邊的名稱
//   POST { old_manager_id, new_manager_id } → 正式移轉（寫入在 membership 領域的 transfer_league_manager 單一交易）
export const GET = withApi(async (request, { params }, actor) => {
  const { leagueId } = await params
  const { searchParams } = new URL(request.url)
  return previewTransfer(leagueId, actor, { old_manager_id: searchParams.get('old_manager_id'), new_manager_id: searchParams.get('new_manager_id') })
}, { access: 'leagueAdmin', label: 'transfer-manager preview', fallback: '預覽失敗', showRaw: true })

export const POST = withApi(async (request, { params }, actor) => {
  const { leagueId } = await params
  return transferManager(leagueId, actor, await request.json())
}, { access: 'leagueAdmin', label: 'transfer-manager', fallback: '移轉失敗', showRaw: true })
