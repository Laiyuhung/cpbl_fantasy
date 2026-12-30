import { withApi } from '@/lib/server/handler'
import { discardOfflineDraft } from '@/lib/server/domains/offlineDraft'

// 手動登錄選秀（#503／#511）：放棄草稿。body: { draftId, revision }（兩者都相同才放棄）。只有管理員／共同管理員。
export const POST = withApi(async (request, { params }, { userId }) => {
  const body = await request.json().catch(() => ({}))
  return discardOfflineDraft((await params).leagueId, userId, body)
}, { access: 'leagueAdmin', label: 'offline-draft/discard' })
