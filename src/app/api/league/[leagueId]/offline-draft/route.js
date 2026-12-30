import { withApi, ApiError } from '@/lib/server/handler'
import { getOfflineDraft, startOfflineDraft, saveOfflineDraft } from '@/lib/server/domains/offlineDraft'

// 手動登錄選秀（#503／#511）：讀取狀態（成員；管理員多拿到草稿內容）、開始登錄、儲存草稿（管理員／共同管理員）。
export const GET = withApi(async (_request, { params }, auth) => getOfflineDraft((await params).leagueId, auth), { access: 'leagueMember', label: 'offline-draft GET' })

// body: { action: 'start' }
export const POST = withApi(async (request, { params }, { userId }) => {
  const { action } = await request.json().catch(() => ({}))
  if (action !== 'start') throw new ApiError(400, '不支援的動作')
  return startOfflineDraft((await params).leagueId, userId)
}, { access: 'leagueAdmin', label: 'offline-draft POST' })

// body: { draftId, revision, entries: [{ managerId, slot, playerId }] }
export const PUT = withApi(async (request, { params }, { userId }) => {
  const body = await request.json().catch(() => ({}))
  return saveOfflineDraft((await params).leagueId, userId, body)
}, { access: 'leagueAdmin', label: 'offline-draft PUT' })
