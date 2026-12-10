'use client'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

// 導覽列的鈴鐺：顯示未讀數；每分鐘、回到分頁時、在通知頁讀完時更新。點下去進 /notifications。
export default function NotificationBell({ className = '', title = '通知' }) {
  const pathname = usePathname()
  const [count, setCount] = useState(0)
  const [loggedIn, setLoggedIn] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications/count', { cache: 'no-store' })
      const data = await res.json()
      setLoggedIn(!!data.logged_in)
      setCount(data.unread_count || 0)
    } catch { /* 網路暫時有問題就維持原本的數字 */ }
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60000)
    const onFocus = () => load()
    const onChanged = () => load()
    window.addEventListener('focus', onFocus)
    window.addEventListener('notifications-changed', onChanged)
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); window.removeEventListener('notifications-changed', onChanged) }
  }, [load, pathname])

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
