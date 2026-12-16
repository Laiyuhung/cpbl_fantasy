import { withApi } from '@/lib/server/handler'
import { listQuota, adjustManagerQuota } from '@/lib/server/domains/adminLeague'

// 後台「額度管理」：查看與手動調整每位玩家的「建立聯盟額度」（帳本 league_quota_ledger，reason = 'admin_adjust'）。只有網站管理員能用。
//   GET  ?q=關鍵字&limit=50        → 玩家清單與餘額。沒有關鍵字時只列出有額度紀錄的玩家（全站有上千位，不整張列出）
//   POST { manager_id, delta, note } → 補發（正數）或扣回（負數）；一次最多 ±50 點，扣回不能讓餘額變成負數
export const GET = withApi(async (request) => {
  const { searchParams } = new URL(request.url)
  return listQuota({ q: searchParams.get('q') || '', limit: searchParams.get('limit') })
}, { access: 'siteAdmin', label: 'admin/quota GET', fallback: '讀取失敗', showRaw: true })

export const POST = withApi(async (request, _context, { userId }) => {
  return adjustManagerQuota(userId, await request.json().catch(() => ({})))
}, { access: 'siteAdmin', label: 'admin/quota POST', fallback: '調整失敗', showRaw: true })
