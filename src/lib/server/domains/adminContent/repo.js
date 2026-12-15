import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { listAll, reply } from '@/lib/server/feedback'

// 公告（announcements）的資料表操作。
const COLS = 'id, title, content, is_active, created_at, updated_at, created_by'

export function listAnnouncements() {
  return supabase.from('announcements').select(COLS).order('created_at', { ascending: false })
}

export function insertAnnouncement(row) {
  return supabase.from('announcements').insert(row).select()
}

export function findAnnouncementActive(id) {
  return supabase.from('announcements').select('is_active').eq('id', id).maybeSingle()
}

export function updateAnnouncement(id, patch) {
  return supabase.from('announcements').update(patch).eq('id', id).select()
}

export function deleteAnnouncement(id) {
  return supabase.from('announcements').delete().eq('id', id)
}

// 公告發佈時資料庫會發通知給所有人（20270109）；數實際發出幾則
export async function countAnnouncementNotifications(announcementId) {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('dedupe_key', `announce:${announcementId}`)
  return error ? 0 : (count || 0)
}

// 玩家回饋：規則（每日上限、通知）在 lib/server/feedback.js，這裡只負責帶入資料庫連線
export const listFeedbackTickets = (status) => listAll(supabase, { status })
export const replyFeedbackTicket = (adminId, body) => reply(supabase, adminId, body)
