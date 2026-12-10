import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'
import { getSessionUserId } from '@/lib/auth'
import { friendlyError } from '@/lib/apiError'
import { pushConfigured, pushNotification } from '@/lib/push'

// 推播訂閱（只能操作自己的）
//   POST   { subscription: PushSubscription JSON, user_agent? }   登記這台裝置（由使用者按按鈕觸發）
//   POST   { test: true }                                          立刻送一則測試通知到自己的所有裝置
//   DELETE { endpoint }                                            取消這台裝置的訂閱
export async function POST(request) {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  if (!pushConfigured()) return NextResponse.json({ success: false, error: '伺服器還沒設定推播金鑰（VAPID），請聯絡管理員' }, { status: 503 })

  if (body?.test) {
    const { data: subs } = await supabase.from('push_subscriptions').select('id, manager_id, endpoint, p256dh, auth').eq('manager_id', userId)
    if (!subs?.length) return NextResponse.json({ success: false, error: '這個帳號還沒有任何裝置開啟推播' }, { status: 400 })
    const { data: n, error } = await supabase.from('notifications').insert({ manager_id: userId, kind: 'system', title: '測試通知', body: '看到這則代表推播設定成功 🎉', link: '/notifications', pushed_at: new Date().toISOString() }).select('id, kind, title, body, link').single()
    if (error) return NextResponse.json({ success: false, error: friendlyError(error, '送出失敗') }, { status: 500 })
    const sent = await pushNotification(supabase, n, subs)
    return NextResponse.json({ success: true, sent, devices: subs.length })
  }

  const sub = body?.subscription
  const endpoint = sub?.endpoint, p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth
  if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) {
    return NextResponse.json({ success: false, error: '訂閱資料不正確' }, { status: 400 })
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
  if (!body?.endpoint) return NextResponse.json({ success: false, error: '缺少 endpoint' }, { status: 400 })
  const { error } = await supabase.from('push_subscriptions').delete().eq('manager_id', userId).eq('endpoint', body.endpoint)
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, '取消失敗') }, { status: 500 })
  return NextResponse.json({ success: true })
}
