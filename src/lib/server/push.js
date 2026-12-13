import 'server-only'
// Web Push 發送：把 notifications 裡還沒推播的通知送到收件人的各個裝置。
//   · 只在伺服器（API／排程）用；VAPID 金鑰在環境變數（沒設定就整個略過，站內通知照常運作）
//   · 推播內容只放標題與一行內文，不放敏感資料；點下去開 link
//   · 對方回 404／410 = 訂閱已失效（解除安裝、清除網站資料）→ 自動刪掉
//   · 收件人關掉推播（notification_prefs.push_enabled = false）或沒有訂閱：直接標記成已處理，不會一直重試
import * as webpush from 'web-push'

let configured = null
export function pushConfigured() {
  if (configured !== null) return configured
  const pub = process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const priv = process.env.VAPID_PRIVATE_KEY
  if (!pub || !priv) return (configured = false)
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', pub, priv)
  return (configured = true)
}

/** 送給一個訂閱。回傳 { ok, gone, status }。 */
export async function sendToSubscription(sub, payload) {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 24, urgency: 'normal' })
    return { ok: true }
  } catch (e) {
    const status = e?.statusCode || 0
    return { ok: false, gone: status === 404 || status === 410, status, message: String(e?.body || e?.message || e).slice(0, 200) }
  }
}

const payloadOf = (n) => ({ title: n.title, body: n.body || '', url: n.link || '/notifications', tag: n.id, kind: n.kind })

/** 把一筆通知送給收件人的所有裝置（只送，不寫資料庫）；回傳 { sent, okSubIds, goneSubIds }。 */
async function sendToDevices(n, subs, send = sendToSubscription) {
  const okSubIds = [], goneSubIds = []
  const results = await Promise.all(subs.map((s) => send(s, payloadOf(n))))
  results.forEach((r, i) => { if (r.ok) okSubIds.push(subs[i].id); else if (r.gone) goneSubIds.push(subs[i].id) })
  return { sent: okSubIds.length, okSubIds, goneSubIds }
}

/** 送一筆通知給收件人的所有裝置；回傳送成功的裝置數。 */
export async function pushNotification(supabase, n, subs) {
  const { sent, okSubIds, goneSubIds } = await sendToDevices(n, subs)
  if (okSubIds.length) await supabase.from('push_subscriptions').update({ last_ok_at: new Date().toISOString() }).in('id', okSubIds)
  if (goneSubIds.length) await supabase.from('push_subscriptions').delete().in('id', goneSubIds)
  return sent
}

// 同時送出的通知數：Workers 上 web-push 的加密吃 CPU，一次不要開太多；也不要 200 筆全部循序等待
const FLUSH_CONCURRENCY = 10

/** 處理所有還沒推播的通知（最近 1 天、一次最多 200 筆）。 */
export async function flushPendingPushes(supabase, { limit = 200, send } = {}) {
  if (!pushConfigured()) return { status: 'not_configured', sent: 0, processed: 0 }
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { data: rows, error } = await supabase.from('notifications').select('id, manager_id, kind, title, body, link')
    .is('pushed_at', null).gte('created_at', since).order('created_at', { ascending: true }).limit(limit)
  if (error) throw error
  if (!rows?.length) return { status: 'idle', sent: 0, processed: 0 }
  const ids = [...new Set(rows.map((r) => r.manager_id))]
  const [{ data: subs }, { data: prefs }] = await Promise.all([
    supabase.from('push_subscriptions').select('id, manager_id, endpoint, p256dh, auth').in('manager_id', ids),
    supabase.from('notification_prefs').select('manager_id, push_enabled').in('manager_id', ids),
  ])
  const subsBy = new Map(), off = new Set((prefs || []).filter((p) => p.push_enabled === false).map((p) => p.manager_id))
  for (const s of subs || []) { if (!subsBy.has(s.manager_id)) subsBy.set(s.manager_id, []); subsBy.get(s.manager_id).push(s) }
  let sent = 0
  for (let i = 0; i < rows.length; i += FLUSH_CONCURRENCY) {
    const chunk = rows.slice(i, i + FLUSH_CONCURRENCY)
    const results = await Promise.all(chunk.map((n) => {
      const list = off.has(n.manager_id) ? [] : subsBy.get(n.manager_id) || []
      return list.length ? sendToDevices(n, list, send) : { sent: 0, okSubIds: [], goneSubIds: [] }
    }))
    const okSubIds = results.flatMap((r) => r.okSubIds)
    const goneSubIds = results.flatMap((r) => r.goneSubIds)
    sent += results.reduce((a, r) => a + r.sent, 0)
    // 每一批只寫 3 次資料庫（原本每個訂閱、每筆通知各一次）
    const now = new Date().toISOString()
    await Promise.all([
      okSubIds.length ? supabase.from('push_subscriptions').update({ last_ok_at: now }).in('id', okSubIds) : null,
      goneSubIds.length ? supabase.from('push_subscriptions').delete().in('id', goneSubIds) : null,
      supabase.from('notifications').update({ pushed_at: now }).in('id', chunk.map((n) => n.id)),
    ])
  }
  return { status: 'ok', sent, processed: rows.length }
}
