import { requireSelf, requireLeagueMember } from '@/lib/server/auth'
import { withApi } from '@/lib/server/handler'
import { parseQuery, parseBody } from '@/lib/server/validate'
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season'
import { proposeTrade, listTradesForViewer } from '@/lib/server/domains/trade'

// POST: 建立 pending trade（發起人必須是登入者本人）
export const POST = withApi(async (request) => {
  const { league_id, initiator_manager_id, recipient_manager_id, initiator_player_ids, recipient_player_ids } = parseBody(await request.json(), {
    league_id: { type: 'uuid', label: '聯盟編號' },
    initiator_manager_id: { type: 'uuid', label: '發起人編號', required: false },
    recipient_manager_id: { type: 'uuid', label: '交易對象編號' },
    initiator_player_ids: { type: 'array', label: '球員ID', max: 50 },
    recipient_player_ids: { type: 'array', label: '球員ID', max: 50 },
  })
  const { errorResponse, userId } = await requireSelf(initiator_manager_id)
  if (errorResponse) return errorResponse
  return proposeTrade(userId, {
    leagueId: league_id,
    recipientId: recipient_manager_id,
    initiatorPlayerIds: initiator_player_ids,
    recipientPlayerIds: recipient_player_ids,
  })
}, { label: 'trade/pending' })

// GET: 取得這位經理人看得到的交易（含球員資料、審核規則）
export const GET = withApi(async (request) => {
  const { league_id, manager_id, time_window } = parseQuery(request.url, {
    league_id: { type: 'uuid', label: '聯盟編號' },
    manager_id: { type: 'uuid', label: '玩家編號', required: false },
    time_window: { type: 'string', required: false, default: DEFAULT_TIME_WINDOW, max: 40 },
  })
  const { errorResponse, userId } = await requireSelf(manager_id)
  if (errorResponse) return errorResponse

  // 必須是這個聯盟的成員：回傳內容含「已接受、等待審核期」的交易（雙方球員與名單），不能讓非成員看到
  const { errorResponse: memberError } = await requireLeagueMember(league_id)
  if (memberError) return memberError

  return listTradesForViewer(league_id, userId, time_window)
}, { label: 'trade/pending' })
