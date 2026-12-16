import { withApi, ok } from '@/lib/server/handler'
import { listAdminPlayers, createAdminPlayer, updateAdminPlayer, previewPlayerDelete, deleteAdminPlayer } from '@/lib/server/domains/adminCpbl'

// 後台球員管理（player_list）。只有網站管理員。
//   GET    ?search=&team=&type=&identity=&available=&sortBy=   → { players }
//   POST   { name, batter_or_pitcher, team?, original_name?, english_last_name?, identity? } → 201 { player }
//   PUT    { player_id, ...要改的欄位 }（球隊不能直接改，要走 /api/admin/players/transfer）→ { player }
//   DELETE ?player_id=&preview=1  → { impact }（只列出會牽連哪些資料）
//   DELETE ?player_id=            → { deleted }（同一個交易連帶刪除）
const opts = (method) => ({ access: 'siteAdmin', label: `admin/players ${method}`, showRaw: true })

export const GET = withApi(async (request) => listAdminPlayers(new URL(request.url).searchParams), opts('GET'))

export const POST = withApi(async (request) => ok(await createAdminPlayer(await request.json()), { status: 201 }), opts('POST'))

export const PUT = withApi(async (request) => updateAdminPlayer(await request.json()), opts('PUT'))

export const DELETE = withApi(async (request) => {
  const q = new URL(request.url).searchParams
  return q.get('preview') ? previewPlayerDelete(q.get('player_id')) : deleteAdminPlayer(q.get('player_id'))
}, opts('DELETE'))
