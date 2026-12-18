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

// 單一推播端點最久等多久：端點卡住不能拖住整批（逾時算一般失敗，不刪訂閱）（#233）
export const SEND_TIMEOUT_MS = 5000
// 一次 flush 的總時間預算：要小於資料庫端 pg_net 的 30 秒逾時；用完就把還沒送的通知放回去，下一分鐘再送（#233）
export const FLUSH_BUDGET_MS = 20000

/** 送給一個訂閱。回傳 { ok, gone, status }。 */
export async function sendToSubscription(sub, payload) {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 24, urgency: 'normal', timeout: SEND_TIMEOUT_MS })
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

/**
 * 處理所有還沒推播的通知（最近 1 天、一次最多 200 筆）。
 * 先用資料庫函式 claim_pending_pushes「認領」：在同一個交易裡把這批的 pushed_at 填成現在並回傳（for update skip locked），
 * 所以上一輪還沒跑完、或兩輪同時跑時，不會撈到同一批、不會重複送（#108）。
 * 取捨：改成最多送一次——認領之後程序當掉，那批不會重送。
 */
export async function flushPendingPushes(supabase, { limit = 200, send, budgetMs = FLUSH_BUDGET_MS } = {}) {
  const startedAt = Date.now()
  if (!pushConfigured()) return { status: 'not_configured', sent: 0, processed: 0 }
  const { data: rows, error } = await supabase.rpc('claim_pending_pushes', { p_limit: limit })
  if (error) throw error
  if (!rows?.length) return { status: 'idle', sent: 0, processed: 0 }
  const ids = [...new Set(rows.map((r) => r.manager_id))]
  const [subsRes, prefsRes] = await Promise.all([
    supabase.from('push_subscriptions').select('id, manager_id, endpoint, p256dh, auth').in('manager_id', ids),
    supabase.from('notification_prefs').select('manager_id, push_enabled').in('manager_id', ids),
  ])
  // 讀訂閱或偏好失敗（例如資料庫逾時）：這批已經被認領、標成 pushed，不處理的話通知會直接消失（讀訂閱失敗）、
  // 或送給已經關閉推播的人（讀偏好失敗）。把認領放回去（pushed_at 設回 null），丟出錯誤讓 cron 回 500 留下紀錄；下一輪再認領（#210）。
  const readError = subsRes.error || prefsRes.error
  if (readError) {
    const { error: releaseError } = await supabase.from('notifications').update({ pushed_at: null }).in('id', rows.map((r) => r.id))
    if (releaseError) console.error('推播：讀取失敗後放回認領也失敗，這批通知不會再送出:', releaseError)
    throw readError
  }
  const subs = subsRes.data, prefs = prefsRes.data
  const subsBy = new Map(), off = new Set((prefs || []).filter((p) => p.push_enabled === false).map((p) => p.manager_id))
  for (const s of subs || []) { if (!subsBy.has(s.manager_id)) subsBy.set(s.manager_id, []); subsBy.get(s.manager_id).push(s) }
  let sent = 0, writeErrors = 0, deferred = 0
  for (let i = 0; i < rows.length; i += FLUSH_CONCURRENCY) {
    // 時間預算用完：把還沒送的通知放回去（pushed_at 設回 null），交給下一分鐘，而不是默默丟掉
    if (Date.now() - startedAt >= budgetMs) {
      const rest = rows.slice(i).map((r) => r.id)
      const { error: releaseError } = await supabase.from('notifications').update({ pushed_at: null }).in('id', rest)
      if (releaseError) console.error('推播：時間預算用完後放回認領失敗，這批通知不會再送出:', releaseError)
      else deferred = rest.length
      break
    }
    const chunk = rows.slice(i, i + FLUSH_CONCURRENCY)
    const results = await Promise.all(chunk.map((n) => {
      const list = off.has(n.manager_id) ? [] : subsBy.get(n.manager_id) || []
      return list.length ? sendToDevices(n, list, send) : { sent: 0, okSubIds: [], goneSubIds: [] }
    }))
    const okSubIds = results.flatMap((r) => r.okSubIds)
    const goneSubIds = results.flatMap((r) => r.goneSubIds)
    sent += results.reduce((a, r) => a + r.sent, 0)
    // 每一批只寫 2 次資料庫（通知已在認領時標記，不用再寫）
    const now = new Date().toISOString()
    const writes = await Promise.all([
      okSubIds.length ? supabase.from('push_subscriptions').update({ last_ok_at: now }).in('id', okSubIds) : null,
      goneSubIds.length ? supabase.from('push_subscriptions').delete().in('id', goneSubIds) : null,
    ])
    for (const w of writes) {
      if (w?.error) { writeErrors++; console.error('推播：更新裝置狀態失敗:', w.error) }
    }
  }
  return { status: 'ok', sent, processed: rows.length - deferred, ...(deferred ? { deferred } : {}), ...(writeErrors ? { writeErrors } : {}) }
}

// ── 即時喚起（#387）──────────────────────────────────────────────────────────
// 資料庫在「通知交易提交之後」用 pg_net 喚起 /api/cron/notify-push（trg_notify_push_wake），每分鐘排程 notify_push_tick() 仍保留當備援。
// 喚起會比排程頻繁（每個產生通知的交易一次），所以這裡做兩件事讓它受控：
//   1) 單一航班（每個執行個體）：已經有一輪在跑時，新的喚起不再開第二輪，只記下「跑完再補一輪」，立刻回 coalesced；
//   2) 排空：一輪處理滿 limit 筆就代表可能還有，接著再認領下一批（最多 DRAIN_MAX_ROUNDS 輪、受總時間預算限制），不用等下一分鐘。
// 認領本身（claim_pending_pushes，for update skip locked）仍是「同一通知同一訂閱不重複發送」的保證；單一航班只是少打幾次資料庫。
export const DRAIN_MAX_ROUNDS = 5
const DRAIN_LIMIT = 200
let draining = false
let rerun = false

export async function drainPendingPushes(supabase, { send, budgetMs = FLUSH_BUDGET_MS, limit = DRAIN_LIMIT, maxRounds = DRAIN_MAX_ROUNDS } = {}) {
  if (draining) { rerun = true; return { status: 'coalesced', sent: 0, processed: 0, rounds: 0 } }
  draining = true
  const startedAt = Date.now()
  let sent = 0, processed = 0, deferred = 0, writeErrors = 0, rounds = 0, last = { status: 'idle' }
  try {
    do {
      rerun = false
      rounds++
      last = await flushPendingPushes(supabase, { limit, send, budgetMs: Math.max(1, budgetMs - (Date.now() - startedAt)) })
      sent += last.sent || 0; processed += last.processed || 0; deferred += last.deferred || 0; writeErrors += last.writeErrors || 0
      if (last.status === 'not_configured') break
      // 時間預算用完、已經有通知被放回去（deferred）：交給下一分鐘排程，不在這裡繼續
      if (last.deferred || Date.now() - startedAt >= budgetMs) break
    } while ((rerun || (last.processed || 0) >= limit) && rounds < maxRounds)
    return { status: last.status === 'not_configured' ? 'not_configured' : processed ? 'ok' : 'idle', sent, processed, rounds, ...(deferred ? { deferred } : {}), ...(writeErrors ? { writeErrors } : {}) }
  } finally {
    draining = false
    rerun = false
  }
}
