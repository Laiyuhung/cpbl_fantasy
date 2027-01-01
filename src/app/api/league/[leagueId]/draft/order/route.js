import { withApi, ApiError } from '@/lib/server/handler'
import { requireSelf, checkLeagueRole } from '@/lib/server/auth'
import { reorderDraft } from '@/lib/server/domains/draft'

// 選秀開始前調整順位（#503、#511）：managerOrder＝調整後的第 1 輪順序（順序：其他輪同一順序；S型、盟主決定：其他輪依S型連動）。
// 盟主決定的聯盟可以改傳 rounds＝每一輪的順序（陣列的陣列，第 1 個是第 1 輪）：每一輪都由盟主自己排（migration 20270183）。
// 只有主委／共同管理員（與 draft/init 同一套權限）；狀態、順序已產生、沒有人被選走、成員集合由資料庫 draft_reorder 在同一個交易檢查。
export const POST = withApi(async (request, { params }) => {
  const { leagueId } = await params
  const { managerId: claimed, managerOrder, rounds } = await request.json().catch(() => ({}))
  const { errorResponse, userId: managerId } = await requireSelf(claimed)
  if (errorResponse) return errorResponse
  if (!managerId) throw new ApiError(400, '缺少玩家編號')
  const { errorResponse: roleError } = await checkLeagueRole(managerId, leagueId)
  if (roleError) return roleError
  return reorderDraft(leagueId, managerId, { managerOrder, rounds })
}, { label: 'draft/order' })
