import { withApi } from '@/lib/server/handler'
import { submitOfflineDraft } from '@/lib/server/domains/offlineDraft'

// 手動登錄選秀（#503／#511）：送出。body: { draftId, revision }。只有管理員／共同管理員。
export const POST = withApi(async (request, { params }, { userId }) => {
  const body = await request.json().catch(() => ({}))
  return submitOfflineDraft((await params).leagueId, userId, body)
}, { access: 'leagueAdmin', label: 'offline-draft/submit' })
