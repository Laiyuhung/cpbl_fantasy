import { requireSelf } from '@/lib/server/auth'
import { withApi, ApiError } from '@/lib/server/handler'
import { assertAnnouncementAdmin, listAnnouncements, createAnnouncement, updateAnnouncement, removeAnnouncement } from '@/lib/server/domains/adminContent'

// 公告管理（只有網站管理員）：?userId= 必須是登入者本人，且每次都重新確認管理員身分。
//   GET → { announcements }（含非活躍）　POST { title, content, is_active } → 建立（發佈時通知所有人）
//   PUT ?id= → 更新　DELETE ?id= → 刪除
// 規則（長度限制、通知數量）在 domains/adminContent。
const OPTIONS = { label: 'admin/announcements', fallback: '伺服器發生錯誤', showRaw: true }

// 回傳 { errorResponse } 或 { userId, params }；順序與舊版相同：登入／本人 → 缺參數 → 管理員
async function gate(request, { needId = false } = {}) {
  const params = new URL(request.url).searchParams
  const userId = params.get('userId')
  const { errorResponse } = await requireSelf(userId)
  if (errorResponse) return { errorResponse }
  const id = params.get('id')
  if (!userId || (needId && !id)) throw new ApiError(400, needId ? '缺少必要參數' : '缺少使用者編號')
  await assertAnnouncementAdmin(userId)
  return { userId, id }
}

export const GET = withApi(async (request) => {
  const g = await gate(request)
  if (g.errorResponse) return g.errorResponse
  return listAnnouncements()
}, OPTIONS)

export const POST = withApi(async (request) => {
  const g = await gate(request)
  if (g.errorResponse) return g.errorResponse
  return createAnnouncement(g.userId, await request.json())
}, OPTIONS)

export const PUT = withApi(async (request) => {
  const g = await gate(request, { needId: true })
  if (g.errorResponse) return g.errorResponse
  return updateAnnouncement(g.id, await request.json())
}, OPTIONS)

export const DELETE = withApi(async (request) => {
  const g = await gate(request, { needId: true })
  if (g.errorResponse) return g.errorResponse
  return removeAnnouncement(g.id)
}, OPTIONS)
