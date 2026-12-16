import { withApi } from '@/lib/server/handler'
import { assertSelf } from '@/lib/server/auth'
import { parseBody, leagueIdFromBody } from '@/lib/server/validate'
import { addWaiverClaim } from '@/lib/server/domains/roster'

// POST /api/waiver_claims：送出 Waiver 申請。優先序與寫入由資料庫 add_waiver_claim 在同一個交易完成（#111）。
// 聯盟編號在 body：withApi 先驗證 league_id 並確認是成員，handler 再驗證其他欄位（訊息沿用 service 原本的）
export const POST = withApi(async (request, _context, { userId }) => {
  const { league_id, manager_id, player_id, drop_player_id, off_waiver } = parseBody(await request.json(), {
    league_id: { type: 'uuid', label: '聯盟編號' },
    manager_id: { type: 'string', label: '玩家編號', required: false, max: 100 },
    player_id: { type: 'uuid', label: '球員編號', missing: '缺少必要欄位' },
    drop_player_id: { type: 'uuid', label: '球員編號', required: false, invalid: '球員ID格式錯誤' },
    off_waiver: { type: 'string', label: '解凍日', required: false, max: 40, invalid: '解凍日格式錯誤' },
  })
  assertSelf(userId, manager_id)
  return addWaiverClaim({ league_id, manager_id: userId, player_id, drop_player_id, off_waiver })
}, { access: 'leagueMember', leagueId: leagueIdFromBody(), label: 'waiver_claims POST' })
