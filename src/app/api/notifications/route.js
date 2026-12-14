import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanDayStart, taiwanToday } from '@/lib/shared/taiwanDate'

// 站內通知（只能看自己的）
//   GET  ?limit=30&before=<ISO 時間>&unread=1&league_id=…   通知列表（新到舊）＋未讀數
//   POST { action: 'read', ids: [...] }  標記已讀；{ action: 'read', all: true } 全部標記已讀（可加 league_id）
//   POST { action: 'delete', ids: [...] }  刪除；{ action: 'delete', all: true } 清空已讀的
export async function GET(request) {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  const q = new URL(request.url).searchParams
  const limit = Math.min(Math.max(parseInt(q.get('limit') || '30', 10) || 30, 1), 100)
  let query = supabase.from('notifications').select('id, league_id, kind, title, body, link, created_at, read_at').eq('manager_id', userId)
    .order('created_at', { ascending: false }).limit(limit + 1)
  if (q.get('before')) query = query.lt('created_at', q.get('before'))
  if (q.get('unread') === '1') query = query.is('read_at', null)
  if (q.get('league_id')) query = query.eq('league_id', q.get('league_id'))
  if (q.get('kind')) query = query.eq('kind', q.get('kind'))
  const [{ data, error }, { count }] = await Promise.all([
    query,
    supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('manager_id', userId).is('read_at', null),
  ])
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, '讀取通知失敗') }, { status: 500 })
  const rows = data || []
  const hasMore = rows.length > limit
  const list = rows.slice(0, limit)
  const lids = [...new Set(list.map((n) => n.league_id).filter(Boolean))]
  let names = {}
  if (lids.length) {
    const { data: ls } = await supabase.from('league_settings').select('league_id, league_name').in('league_id', lids)
    names = Object.fromEntries((ls || []).map((l) => [l.league_id, l.league_name]))
  }
  return NextResponse.json({ success: true, unread_count: count || 0, has_more: hasMore, notifications: list.map((n) => ({ ...n, league_name: names[n.league_id] || null })) })
}

export async function POST(request) {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  const { action, ids, all, league_id: leagueId } = body || {}
  const idList = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string').slice(0, 200) : []
  if (action === 'read') {
    let q = supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('manager_id', userId).is('read_at', null)
    if (all) { if (leagueId) q = q.eq('league_id', leagueId) } else if (idList.length) q = q.in('id', idList)
    else return NextResponse.json({ success: false, error: '沒有指定通知' }, { status: 400 })
    const { error } = await q
    if (error) return NextResponse.json({ success: false, error: friendlyError(error, '更新失敗') }, { status: 500 })
    return NextResponse.json({ success: true })
  }
  if (action === 'delete') {
    // 今天的「測試通知」不能刪：每天測試次數是用它們來數的，刪掉就能重置額度
    const dayStart = taiwanDayStart(taiwanToday()).toISOString()
    let q = supabase.from('notifications').delete().eq('manager_id', userId).or(`kind.neq.system,title.neq.測試通知,created_at.lt.${dayStart}`)
    if (all) q = q.not('read_at', 'is', null)
    else if (idList.length) q = q.in('id', idList)
    else return NextResponse.json({ success: false, error: '沒有指定通知' }, { status: 400 })
    const { error } = await q
    if (error) return NextResponse.json({ success: false, error: friendlyError(error, '刪除失敗') }, { status: 500 })
    return NextResponse.json({ success: true })
  }
  return NextResponse.json({ success: false, error: '不支援的操作' }, { status: 400 })
}
