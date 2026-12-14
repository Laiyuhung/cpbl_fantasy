import { isKnownPushEndpoint, MAX_PUSH_SUBSCRIPTIONS } from '@/lib/shared/queryInput'
import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { pushConfigured, pushNotification } from '@/lib/server/push'
import { taiwanDayStart, taiwanToday } from '@/lib/shared/taiwanDate'

// 推播訂閱（只能操作自己的）
//   POST   { subscription: PushSubscription JSON, user_agent? }   登記這台裝置（由使用者按按鈕觸發）
//   POST   { test: true }                                          立刻送一則測試通知到自己的所有裝置（每人每天最多 TEST_DAILY_LIMIT 次，以台灣日期計，超過回 429）
//   DELETE { endpoint }                                            取消這台裝置的訂閱
//   DELETE { id }                                                  移除帳號下的某一台裝置（設定頁的裝置清單用；只能移除自己的）
const TEST_DAILY_LIMIT = 50
const TEST_TITLE = '測試通知'

export async function POST(request) {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  if (!pushConfigured()) return NextResponse.json({ success: false, error: '伺服器還沒設定推播金鑰（VAPID），請聯絡管理員' }, { status: 503 })

  if (body?.test) {
    const { data: subs } = await supabase.from('push_subscriptions').select('id, manager_id, endpoint, p256dh, auth').eq('manager_id', userId)
    if (!subs?.length) return NextResponse.json({ success: false, error: '這個帳號還沒有任何裝置開啟推播' }, { status: 400 })
    // 每天限量：數今天（台灣時間 00:00 起）已經送出的測試通知
    const dayStart = taiwanDayStart(taiwanToday()).toISOString()
    const { count: usedToday } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('manager_id', userId).eq('kind', 'system').eq('title', TEST_TITLE).gte('created_at', dayStart)
    if ((usedToday || 0) >= TEST_DAILY_LIMIT) return NextResponse.json({ success: false, limited: true, error: `今天的測試通知已達上限（${TEST_DAILY_LIMIT} 次），請明天再試` }, { status: 429 })
    const { data: n, error } = await supabase.from('notifications').insert({ manager_id: userId, kind: 'system', title: TEST_TITLE, body: '看到這則代表推播設定成功 🎉', link: '/notifications', pushed_at: new Date().toISOString() }).select('id, kind, title, body, link').single()
    if (error) return NextResponse.json({ success: false, error: friendlyError(error, '送出失敗') }, { status: 500 })
    const sent = await pushNotification(supabase, n, subs)
    return NextResponse.json({ success: true, sent, devices: subs.length, remaining: Math.max(0, TEST_DAILY_LIMIT - (usedToday || 0) - 1) })
  }

  const sub = body?.subscription
  const endpoint = sub?.endpoint, p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !isKnownPushEndpoint(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string' || !p256dh || !auth) {
    return NextResponse.json({ success: false, error: '訂閱資料不正確' }, { status: 400 })
  }
  // 每人最多 MAX_PUSH_SUBSCRIPTIONS 個裝置（同一個 endpoint 重新訂閱不算新增）
  const { data: mine } = await supabase.from('push_subscriptions').select('endpoint').eq('manager_id', userId)
  if (!(mine || []).some((m) => m.endpoint === endpoint) && (mine || []).length >= MAX_PUSH_SUBSCRIPTIONS) {
    return NextResponse.json({ success: false, error: `最多只能開啟 ${MAX_PUSH_SUBSCRIPTIONS} 個裝置的推播，請先取消不用的裝置` }, { status: 400 })
  }
  const { error } = await supabase.from('push_subscriptions').upsert({
    manager_id: userId, endpoint, p256dh, auth, user_agent: String(body.user_agent || '').slice(0, 200) || null,
  }, { onConflict: 'endpoint' })
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, '訂閱失敗') }, { status: 500 })
  // 開啟推播 = 同時把偏好的「推播」打開
  await supabase.from('notification_prefs').upsert({ manager_id: userId, push_enabled: true, updated_at: new Date().toISOString() }, { onConflict: 'manager_id' })
  return NextResponse.json({ success: true })
}

export async function DELETE(request) {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  if (!body?.endpoint && !body?.id) return NextResponse.json({ success: false, error: '缺少 endpoint 或 id' }, { status: 400 })
  let q = supabase.from('push_subscriptions').delete().eq('manager_id', userId)
  q = body.id ? q.eq('id', String(body.id)) : q.eq('endpoint', body.endpoint)
  const { error } = await q
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, '取消失敗') }, { status: 500 })
  return NextResponse.json({ success: true })
}
