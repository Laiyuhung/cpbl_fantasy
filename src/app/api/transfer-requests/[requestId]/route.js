import { withApi } from '@/lib/server/handler'
import { getMyTransferRequest, respondToMyTransferRequest } from '@/lib/server/domains/membership'

// 接手隊伍請求頁（/transfer/<請求編號>）的 API（#175）。請求只對「被請求接手的那一個人」有效：
//   · 沒登入 → 401；請求不存在、或不是你的 → 一律回同一個 404（不透露別人的請求存不存在）。
//   · GET  → { request, league, team_name, old_manager_name, requester_name }
//   · POST { action: 'accept' | 'decline' } → 接受（在資料庫的同一個交易內移轉）／婉拒
export const GET = withApi(async (_request, { params }, { userId }) => {
  const { requestId } = await params
  return getMyTransferRequest(requestId, userId)
}, { access: 'session', label: 'transfer-request GET', fallback: '讀取移轉請求失敗' })

export const POST = withApi(async (request, { params }, { userId }) => {
  const { requestId } = await params
  const { action } = await request.json().catch(() => ({}))
  return respondToMyTransferRequest(requestId, userId, action)
}, { access: 'session', label: 'transfer-request POST', fallback: '處理失敗，請稍後再試' })
