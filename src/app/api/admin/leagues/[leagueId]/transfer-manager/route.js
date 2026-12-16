import { withApi } from '@/lib/server/handler'
import { previewTransfer, transferManager } from '@/lib/server/domains/adminLeague'

// 移轉隊伍（把某位成員的隊伍交給另一位玩家，#175）。
// 誰能用：這個聯盟的管理員／共同管理員，或網站管理員（不是聯盟成員也可以，方便協助）；規則在 domains/adminLeague：
//   · 聯盟管理員只能「送出接手請求」，對方登入並在 /transfer/<請求編號> 接受後才移轉（季中也可以）
//   · 網站管理員另外可以協助直接移轉（mode: 'direct'）
//   · 副管理員的隊伍只有聯盟管理員（或網站管理員）能移轉；管理員不能被移轉
//   GET（不帶參數）→ 還在等對方回覆的請求
//   GET  ?old_manager_id=…&new_identifier=（信箱或使用者 ID）→ 預覽兩邊的名稱
//   POST { old_manager_id, new_identifier, mode?: 'request' | 'direct' } → 送出請求／直接移轉
//   POST { action: 'cancel', request_id } → 取消請求
export const GET = withApi(async (request, { params }, actor) => {
  const { leagueId } = await params
  const { searchParams } = new URL(request.url)
  return previewTransfer(leagueId, actor, Object.fromEntries(searchParams))
}, { access: 'leagueMember', label: 'transfer-manager preview', fallback: '預覽失敗', showRaw: true })

export const POST = withApi(async (request, { params }, actor) => {
  const { leagueId } = await params
  return transferManager(leagueId, actor, await request.json())
}, { access: 'leagueMember', label: 'transfer-manager', fallback: '移轉失敗', showRaw: true })
