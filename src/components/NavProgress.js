'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { createBarController, finishNav, isInternalNavClick, isNavActive, startNav, subscribeNav } from '@/lib/client/navProgress'

// 換頁進度條（全站，掛在 root layout 一次）：
//   · 點到站內連結（<a>／next/link）→ 立刻開始；router.push／replace 由 lib/client/navigation.js 的 useRouter 通知
//   · pathname 改變（新頁面已顯示）→ 補滿並收起；超時保險見 navProgress.js
export default function NavProgress() {
  const pathname = usePathname()
  const [bar, setBar] = useState({ active: false, leaving: false })
  const { active, leaving } = bar

  // 淡出計時器由 controller 管理：新一次換頁開始與元件卸載時都會取消，不會誤關新的進度條
  useEffect(() => {
    const controller = createBarController(setBar)
    const off = subscribeNav(controller.onNav)
    return () => { off(); controller.dispose() }
  }, [])

  useEffect(() => { if (isNavActive()) finishNav() }, [pathname])

  useEffect(() => {
    const onClick = (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (isInternalNavClick(e, a, { origin: window.location.origin, pathname: window.location.pathname })) startNav()
    }
    // 捕獲階段：在任何元件的 onClick 之前就開始，不受 stopPropagation 影響
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  if (!active) return null
  return (
    <div role="progressbar" aria-label="頁面載入中" aria-busy="true" className="pointer-events-none fixed inset-x-0 top-0 z-[100400] h-[3px]">
      <div className={`nav-progress-bar h-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)] ${leaving ? 'nav-progress-done' : 'nav-progress-run'}`} />
    </div>
  )
}
