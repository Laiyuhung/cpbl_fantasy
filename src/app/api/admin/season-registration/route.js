import { withApi } from '@/lib/server/handler'
import { listSeasonStartPlayers, addSeasonStartPlayer, removeSeasonStartPlayer } from '@/lib/server/domains/adminSystem'

// 季初登錄（只有網站管理員）：新增時資料庫 trigger（trg_auto_apply_reg）會自動套用到各聯盟。

export const GET = withApi(async () => ({ playerIds: await listSeasonStartPlayers('registration') }), { access: 'siteAdmin', label: 'admin/season-registration', showRaw: true })

export const POST = withApi(async (request) => {
  const { player_id } = await request.json()
  return Response.json({ success: true, registration: await addSeasonStartPlayer('registration', player_id) }, { status: 201 })
}, { access: 'siteAdmin', label: 'admin/season-registration', showRaw: true })

export const DELETE = withApi(async (request) => {
  await removeSeasonStartPlayer('registration', new URL(request.url).searchParams.get('player_id'))
  return {}
}, { access: 'siteAdmin', label: 'admin/season-registration', showRaw: true })
