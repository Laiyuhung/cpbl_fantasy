import { withApi } from '@/lib/server/handler'
import { listSeasonStartPlayers, addSeasonStartPlayer, removeSeasonStartPlayer } from '@/lib/server/domains/adminSystem'

// 開季一軍（只有網站管理員）：必須先有季初登錄才能設定；新增時 trigger（trg_auto_apply_major）會自動套用。

export const GET = withApi(async () => ({ playerIds: await listSeasonStartPlayers('major') }), { access: 'siteAdmin', label: 'admin/season-major', showRaw: true })

export const POST = withApi(async (request) => {
  const { player_id } = await request.json()
  return Response.json({ success: true, major: await addSeasonStartPlayer('major', player_id) }, { status: 201 })
}, { access: 'siteAdmin', label: 'admin/season-major', showRaw: true })

export const DELETE = withApi(async (request) => {
  await removeSeasonStartPlayer('major', new URL(request.url).searchParams.get('player_id'))
  return {}
}, { access: 'siteAdmin', label: 'admin/season-major', showRaw: true })
