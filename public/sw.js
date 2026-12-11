// CPBL Fantasy Service Worker：只負責「推播通知」，不快取任何頁面或資料（避免顯示過期或別人的資料）。
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { title: 'CPBL Fantasy', body: event.data ? event.data.text() : '' } }
  const title = data.title || 'CPBL Fantasy'
  // 收到推播時叫開著的頁面更新鈴鐺數字（頁面不用定時去問）
  const tellPages = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((list) => list.forEach((c) => c.postMessage({ type: 'notification-pushed' })))
    .catch(() => {})
  event.waitUntil(Promise.all([tellPages, self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || undefined,
    data: { url: data.url || '/notifications' },
  })]))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL((event.notification.data && event.notification.data.url) || '/notifications', self.location.origin).href
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of all) {
      if (c.url.startsWith(self.location.origin) && 'focus' in c) {
        await c.focus()
        if ('navigate' in c) { try { await c.navigate(url) } catch (e) { /* 忽略 */ } }
        return
      }
    }
    await self.clients.openWindow(url)
  })())
})
