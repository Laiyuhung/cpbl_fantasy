// 瀏覽器端的推播工具：判斷這台裝置能不能收推播、登記／取消訂閱。
//   iOS（iPhone／iPad）只有「加到主畫面」之後開啟的 App 才收得到推播（iOS 16.4 以上）；Android、電腦的瀏覽器直接可以。

export function detectEnv() {
  if (typeof window === 'undefined') return { ssr: true }
  const ua = navigator.userAgent || ''
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const android = /Android/i.test(ua)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  return {
    ios, android, standalone, supported,
    permission: 'Notification' in window ? Notification.permission : 'unsupported',
    needsInstall: ios && !standalone, // iOS 一定要先加到主畫面
    browser: /Edg\//.test(ua) ? 'edge' : /Firefox\//.test(ua) ? 'firefox' : /CriOS|Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other',
  }
}

const b64ToBytes = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

export async function currentSubscription() {
  try {
    if (!('serviceWorker' in navigator)) return null
    const reg = await navigator.serviceWorker.getRegistration('/sw.js') || await navigator.serviceWorker.ready
    return await reg.pushManager.getSubscription()
  } catch { return null }
}

/** 開啟這台裝置的推播（必須由使用者按按鈕觸發）。成功回傳 { ok: true }，失敗回傳 { ok: false, error }。 */
export async function enablePush(vapidPublicKey) {
  try {
    const env = detectEnv()
    if (!env.supported) return { ok: false, error: env.ios ? '請先把網站加到主畫面，再從主畫面的圖示開啟後設定（見教學）' : '這個瀏覽器不支援推播' }
    if (!vapidPublicKey) return { ok: false, error: '伺服器還沒設定推播金鑰，請聯絡管理員' }
    const perm = await Notification.requestPermission()
    if (perm !== 'granted') return { ok: false, error: perm === 'denied' ? '通知權限被封鎖了，請到瀏覽器或手機的網站設定把通知改成「允許」（見教學）' : '你沒有允許通知' }
    const reg = await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidPublicKey) })
    const res = await fetch('/api/notifications/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), user_agent: navigator.userAgent }) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.success) return { ok: false, error: data.error || '登記失敗' }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** 訂閱網址的雜湊（和伺服器 prefs API 的 hash 同一算法），用來在裝置清單裡認出「這台」。 */
export async function endpointHash(endpoint) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
  } catch { return null }
}

export async function disablePush() {
  try {
    const sub = await currentSubscription()
    if (sub) {
      await fetch('/api/notifications/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) })
      await sub.unsubscribe()
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e?.message || e) }
  }
}
