import { withApi } from '@/lib/server/handler'
import { assertSelf } from '@/lib/server/auth'
import { parseBody, parseQuery, leagueIdFromQuery } from '@/lib/server/validate'
import { listMyClaims, cancelClaim, reorderClaims } from '@/lib/server/domains/roster'

// GET ?league_id=&manager_id= 我的待處理申請（含今天已處理的結果）
// 缺欄位的訊息沿用原本的「缺少聯盟編號或玩家編號」
const MISSING_LIST = '缺少聯盟編號或玩家編號'
export const GET = withApi(async (request, _context, { userId }) => {
  const { league_id, manager_id } = parseQuery(request.url, {
    league_id: { type: 'uuid', label: '聯盟編號', missing: MISSING_LIST },
    manager_id: { type: 'string', label: '玩家編號', max: 100, missing: MISSING_LIST },
  })
  return listMyClaims(league_id, assertSelf(userId, manager_id))
}, { access: 'leagueMember', leagueId: leagueIdFromQuery('league_id', { missing: MISSING_LIST }), label: 'waiver_claims/manage GET' })

// DELETE { claim_id, manager_id } 取消申請
// PUT { claims_order: [{ id, priority }], manager_id } 重新排序
// 這兩個請求不帶聯盟編號（前端只傳申請編號），所以只要求登入；資料庫函式只會動到登入者自己的申請（#111）
const MISSING_CANCEL = '缺少 claim_id 或 manager_id'
export const DELETE = withApi(async (request, _context, { userId }) => {
  const { claim_id, manager_id } = parseBody(await request.json(), {
    claim_id: { type: 'uuid', label: '申請編號', missing: MISSING_CANCEL },
    manager_id: { type: 'string', label: '玩家編號', max: 100, missing: MISSING_CANCEL },
  })
  return cancelClaim(assertSelf(userId, manager_id), claim_id)
}, { access: 'session', label: 'waiver_claims/manage DELETE' })

const BAD_ORDER = { missing: '請求內容格式錯誤', invalid: '請求內容格式錯誤' }
export const PUT = withApi(async (request, _context, { userId }) => {
  const { claims_order, manager_id } = parseBody(await request.json(), {
    claims_order: { type: 'array', label: '申請順序', max: 100, ...BAD_ORDER },
    manager_id: { type: 'string', label: '玩家編號', max: 100, ...BAD_ORDER },
  })
  return reorderClaims(assertSelf(userId, manager_id), claims_order)
}, { access: 'session', label: 'waiver_claims/manage PUT' })
