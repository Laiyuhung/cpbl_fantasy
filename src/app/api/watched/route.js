import { withApi } from '@/lib/server/handler'
import { assertSelf } from '@/lib/server/auth'
import { parseBody, parseQuery, leagueIdFromBody, leagueIdFromQuery } from '@/lib/server/validate'
import { getWatched, watchPlayer, unwatchPlayer } from '@/lib/server/domains/roster'

// 關注名單：GET 取得　POST 加入　DELETE 移除（只能操作自己的）
// 聯盟編號在 query／body：withApi 先驗證 league_id 並確認是成員
const MANAGER_ID = { type: 'string', label: '玩家編號', required: false, max: 100 }
const BODY = {
  league_id: { type: 'uuid', label: '聯盟編號' },
  manager_id: MANAGER_ID,
  player_id: { type: 'uuid', label: '球員編號', missing: '缺少必要欄位' },
}

export const GET = withApi(async (request, _context, { userId }) => {
  const { league_id, manager_id } = parseQuery(request.url, { league_id: { type: 'uuid', label: '聯盟編號' }, manager_id: MANAGER_ID })
  return getWatched(league_id, assertSelf(userId, manager_id))
}, { access: 'leagueMember', leagueId: leagueIdFromQuery(), label: 'watched GET', fallback: '伺服器發生錯誤' })

export const POST = withApi(async (request, _context, { userId }) => {
  const { league_id, manager_id, player_id } = parseBody(await request.json(), BODY)
  return watchPlayer({ league_id, manager_id: assertSelf(userId, manager_id), player_id })
}, { access: 'leagueMember', leagueId: leagueIdFromBody(), label: 'watched POST', fallback: '伺服器發生錯誤' })

// 缺聯盟編號沿用原本的「缺少必要欄位」（以前 DELETE 只檢查本人，聯盟編號由 service 檢查）
export const DELETE = withApi(async (request, _context, { userId }) => {
  const { league_id, manager_id, player_id } = parseBody(await request.json(), { ...BODY, league_id: { ...BODY.league_id, missing: '缺少必要欄位' } })
  return unwatchPlayer({ league_id, manager_id: assertSelf(userId, manager_id), player_id })
}, { access: 'leagueMember', leagueId: leagueIdFromBody('league_id', { missing: '缺少必要欄位' }), label: 'watched DELETE', fallback: '伺服器發生錯誤' })
