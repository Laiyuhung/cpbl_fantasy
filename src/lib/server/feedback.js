import 'server-only'
import { ApiError } from '@/lib/server/handler'
import { FEEDBACK_DAILY_LIMIT, taiwanDayStartIso, validateFeedback, validateReply } from '@/lib/shared/feedback'

const COLS = 'id, manager_id, subject, body, created_at, reply, replied_at'

/** 今天（台灣時間）已送出幾則 */
export async function countToday(supabase, userId, now = new Date()) {
  const { count, error } = await supabase.from('feedback_tickets').select('id', { count: 'exact', head: true })
    .eq('manager_id', userId).gte('created_at', taiwanDayStartIso(now))
  if (error) throw error
  return count || 0
}

export async function listMine(supabase, userId, now = new Date()) {
  const [{ data, error }, used] = await Promise.all([
    supabase.from('feedback_tickets').select(COLS).eq('manager_id', userId).order('created_at', { ascending: false }).limit(100),
    countToday(supabase, userId, now),
  ])
  if (error) throw error
  return { tickets: data || [], used_today: used, daily_limit: FEEDBACK_DAILY_LIMIT, remaining_today: Math.max(0, FEEDBACK_DAILY_LIMIT - used) }
}

// 資料庫觸發器是最後一道防線（兩個請求同時送出也不會超過）；這裡先擋一次，才有清楚的訊息
export const LIMIT_MESSAGE = `你今天已送出 ${FEEDBACK_DAILY_LIMIT} 則（每人每天最多 ${FEEDBACK_DAILY_LIMIT} 則），請明天再試`

export async function submit(supabase, userId, input, now = new Date()) {
  const v = validateFeedback(input?.subject, input?.body)
  if (!v.ok) throw new ApiError(400, v.error)
  if ((await countToday(supabase, userId, now)) >= FEEDBACK_DAILY_LIMIT) throw new ApiError(429, LIMIT_MESSAGE)
  const { data, error } = await supabase.from('feedback_tickets').insert({ manager_id: userId, subject: v.subject, body: v.body }).select(COLS).single()
  if (error) {
    if (String(error.message || '').includes('feedback_daily_limit')) throw new ApiError(429, LIMIT_MESSAGE)
    throw error
  }
  return data
}

export async function listAll(supabase, { status = 'all', limit = 100 } = {}) {
  let q = supabase.from('feedback_tickets').select(COLS).order('created_at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 200))
  if (status === 'open') q = q.is('reply', null)
  else if (status === 'answered') q = q.not('reply', 'is', null)
  const { data, error } = await q
  if (error) throw error
  const rows = data || []
  const ids = [...new Set(rows.map((r) => r.manager_id))]
  let names = {}
  if (ids.length) {
    const { data: ms, error: me } = await supabase.from('managers').select('manager_id, name').in('manager_id', ids)
    if (me) throw me
    names = Object.fromEntries((ms || []).map((m) => [m.manager_id, m.name]))
  }
  return rows.map((r) => ({ ...r, manager_name: names[r.manager_id] || '（未知玩家）' }))
}

export async function reply(supabase, adminId, input, now = new Date()) {
  if (!input?.id || typeof input.id !== 'string') throw new ApiError(400, '缺少反映編號')
  const v = validateReply(input.reply)
  if (!v.ok) throw new ApiError(400, v.error)
  const { data, error } = await supabase.from('feedback_tickets')
    .update({ reply: v.reply, replied_at: now.toISOString(), replied_by: adminId }).eq('id', input.id).select(COLS).maybeSingle()
  if (error) throw error
  if (!data) throw new ApiError(404, '找不到這則反映')
  return data
}
