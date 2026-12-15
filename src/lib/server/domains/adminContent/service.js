import 'server-only'
import { ApiError } from '@/lib/shared/apiError'
import { isSiteAdminFresh } from '@/lib/server/auth'
import { readPhotoPrivacyConfig, writePhotoPrivacyConfig } from '@/lib/server/photoPrivacy'
import * as repo from './repo'

// 網站內容管理：公告、玩家回饋、球員照片隱私。

const MAX_TITLE = 80
const MAX_CONTENT = 5000

// 標題／內容檢查（前端也有同樣的限制；這裡才是真正擋的人）
function validateText(title, content) {
  if (typeof title !== 'string' || typeof content !== 'string' || !title.trim() || !content.trim()) return '請提供標題與內容'
  if (title.trim().length > MAX_TITLE) return `標題最多 ${MAX_TITLE} 字`
  if (content.trim().length > MAX_CONTENT) return `內容最多 ${MAX_CONTENT} 字`
  return ''
}

// 公告管理只給站內管理員（每次都查資料庫，不信快取）
export async function assertAnnouncementAdmin(userId) {
  if (!(await isSiteAdminFresh(userId))) throw new ApiError(403, '沒有權限或尚未登入')
}

const PUBLISHED_NO_NOTIFY = '公告已發佈（沒有發出通知：通知總開關關閉，或資料庫尚未更新）'

export async function listAnnouncements() {
  const { data, error } = await repo.listAnnouncements()
  if (error) throw error
  return { announcements: data || [] }
}

export async function createAnnouncement(userId, { title, content, is_active } = {}) {
  const invalid = validateText(title, content)
  if (invalid) throw new ApiError(400, invalid)
  const { data, error } = await repo.insertAnnouncement({
    title: title.trim(),
    content: content.trim(),
    is_active: is_active !== undefined ? is_active : true,
    created_by: userId,
  })
  if (error) throw error
  const notified = data[0].is_active ? await repo.countAnnouncementNotifications(data[0].id) : 0
  return {
    announcement: data[0],
    notified,
    message: !data[0].is_active ? '公告已儲存為草稿（不會通知）' : notified > 0 ? `公告已發佈，並已通知 ${notified} 位使用者` : PUBLISHED_NO_NOTIFY,
  }
}

export async function updateAnnouncement(id, { title, content, is_active } = {}) {
  const invalid = validateText(title, content)
  if (invalid) throw new ApiError(400, invalid)
  const { data: before } = await repo.findAnnouncementActive(id)
  const { data, error } = await repo.updateAnnouncement(id, {
    title: title.trim(),
    content: content.trim(),
    is_active: is_active !== undefined ? is_active : true,
  })
  if (error) throw error
  if (!data || data.length === 0) throw new ApiError(404, '找不到這則公告')
  const justPublished = data[0].is_active && before && before.is_active === false
  const notified = justPublished ? await repo.countAnnouncementNotifications(data[0].id) : 0
  return {
    announcement: data[0],
    notified,
    message: justPublished
      ? (notified > 0 ? `公告已發佈，並已通知 ${notified} 位使用者` : PUBLISHED_NO_NOTIFY)
      : '公告已更新（已發佈的公告修改後不會再次通知）',
  }
}

export async function removeAnnouncement(id) {
  const { error } = await repo.deleteAnnouncement(id)
  if (error) throw error
  return { message: '公告已刪除' }
}

// ── 玩家回饋（管理員）──
export async function listFeedback(status = 'all') {
  return { tickets: await repo.listFeedbackTickets(status) }
}

export async function replyFeedback(adminId, body) {
  return { ticket: await repo.replyFeedbackTicket(adminId, body) }
}

// ── 球員照片隱私 ──
export async function getPhotoPrivacy() {
  const config = await readPhotoPrivacyConfig()
  return { forceDefaultPlayerPhoto: Boolean(config.forceDefaultPlayerPhoto) }
}

export async function setPhotoPrivacy(forceDefaultPlayerPhoto) {
  const updated = await writePhotoPrivacyConfig({ forceDefaultPlayerPhoto: Boolean(forceDefaultPlayerPhoto) })
  return { forceDefaultPlayerPhoto: Boolean(updated.forceDefaultPlayerPhoto) }
}
