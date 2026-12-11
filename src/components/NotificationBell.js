'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'

// 導覽列的鈴鐺：顯示未讀數。為了不增加伺服器負擔，不再定時輪詢：
//   · 開啟／重新整理網頁時問一次（桌面版與手機版兩顆鈴鐺共用同一個請求與結果）
//   · 收到推播時（service worker 通知頁面）、在通知頁讀完時（notifications-changed）更新
//   · 切回分頁／視窗：距離上次查詢超過 5 分鐘才再問一次
//   點下去進 /notifications（那頁自己會載入最新的）。
const STALE_MS = 5 * 60 * 1000
const shared = { at: 0, inflight: null, last: { logged_in: false, unread_count: 0 }, listeners: new Set() }

function fetchShared(force = false) {
  if (shared.inflight) return shared.inflight
  if (!force && shared.last.logged_in && Date.now() - shared.at < STALE_MS) return Promise.resolve(shared.last)
  shared.inflight = fetch('/api/notifications/count', { cache: 'no-store' })
    .then((r) => r.json())
    .then((d) => {
      shared.last = { logged_in: !!d.logged_in, unread_count: d.unread_count || 0 }
      shared.at = Date.now()
      shared.listeners.forEach((fn) => fn(shared.last))
      return shared.last
    })
    .catch(() => shared.last) // 網路暫時有問題就維持原本的數字
    .finally(() => { shared.inflight = null })
  return shared.inflight
}

export default function NotificationBell({ className = '', title = '通知' }) {
  const [state, setState] = useState(shared.last)

  useEffect(() => {
    const apply = (v) => setState(v)
    shared.listeners.add(apply)
    fetchShared()
    const onFocus = () => fetchShared()
    const onVisible = () => { if (document.visibilityState === 'visible') fetchShared() }
    const onChanged = () => fetchShared(true)
    const onSw = (e) => { if (e.data?.type === 'notification-pushed') fetchShared(true) }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('notifications-changed', onChanged)
    navigator.serviceWorker?.addEventListener('message', onSw)
    return () => {
      shared.listeners.delete(apply)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('notifications-changed', onChanged)
      navigator.serviceWorker?.removeEventListener('message', onSw)
    }
  }, [])

  const loggedIn = state.logged_in
  const count = state.unread_count

  if (!loggedIn) return null
  return (
    <Link href="/notifications" title={title} aria-label={count ? `${title}（${count} 則未讀）` : title} data-testid="notification-bell" className={`relative ${className}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
        <path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 01-3.46 0" />
      </svg>
      {count > 0 && (
        <span data-testid="notification-badge" className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-rose-500 px-1 text-center text-[10px] font-black leading-[1.1rem] text-white">{count > 99 ? '99+' : count}</span>
      )}
    </Link>
  )
}
