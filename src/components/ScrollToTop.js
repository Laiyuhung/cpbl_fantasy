'use client'

import { useEffect, useRef, useState } from 'react'
import { shouldShowScrollTop, scrollTopBehavior } from '@/lib/client/scrollTop'

// 全站的「回到最上」按鈕：頁面往下捲超過一個螢幕後，在右下角浮出；點了平滑捲回最上面。
// 掛在 root layout 一次。選秀頁這類自己把高度鎖在一個螢幕、改在內層捲動的頁面，window 不會捲，所以不會出現。
export default function ScrollToTop() {
  const [visible, setVisible] = useState(false)
  const frame = useRef(0)

  useEffect(() => {
    const update = () => {
      frame.current = 0
      setVisible(shouldShowScrollTop(window.scrollY, window.innerHeight))
    }
    // 捲動事件很密：每個畫面最多算一次
    const onScroll = () => {
      if (!frame.current) frame.current = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame.current) cancelAnimationFrame(frame.current)
    }
  }, [])

  const goTop = () => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: scrollTopBehavior(reduced) })
  }

  return (
    <button
      type="button"
      onClick={goTop}
      aria-label="回到最上"
      title="回到最上"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      // z-[900]：在側欄／頂欄之上，在提示訊息（2000）與各種彈窗（10 萬以上）之下
      className={`fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-[900] flex h-11 w-11 items-center justify-center rounded-full bg-red-800 text-white shadow-lg ring-1 ring-black/10 transition duration-200 hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 active:scale-95 dark:ring-white/20 print:hidden motion-reduce:transition-none ${
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'
      }`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="6 15 12 9 18 15" />
      </svg>
    </button>
  )
}
