'use client'

import { useEffect, useRef, useState } from 'react'

// 橫向可捲動的一排（例如球員的數據列）：
//   · 內容放得下就一般顯示；放不下才捲動，每一格不會被擠扁（格子本身要加 shrink-0）
//   · 還有內容的那一邊會淡出，提示「還有更多」；捲到底、或捲回開頭，那一邊的淡出就消失
//   · 電腦版（有滑鼠）顯示一條細的捲動條，手機版隱藏（樣式見 globals.css 的 .strip-scroll）
// 偵測方式用 IntersectionObserver 看頭尾兩個小記號有沒有進入畫面，不用監聽捲動事件、也不會每次重畫都量版面，
// 選秀頁這種每秒都重畫、又有很多排的地方才不會變慢。
const FADE = 28

export default function ScrollStrip({ children, className = '', ...rest }) {
  const scrollerRef = useRef(null)
  const startRef = useRef(null)
  const endRef = useRef(null)
  const [more, setMore] = useState({ left: false, right: false })

  useEffect(() => {
    const root = scrollerRef.current
    if (!root || typeof IntersectionObserver === 'undefined') return
    const watch = (el, key) => {
      const io = new IntersectionObserver(
        ([entry]) => setMore((prev) => (prev[key] === !entry.isIntersecting ? prev : { ...prev, [key]: !entry.isIntersecting })),
        { root, threshold: 1 },
      )
      io.observe(el)
      return io
    }
    const a = watch(startRef.current, 'left')
    const b = watch(endRef.current, 'right')
    return () => { a.disconnect(); b.disconnect() }
  }, [])

  const mask = more.left && more.right
    ? `linear-gradient(to right, transparent, #000 ${FADE}px, #000 calc(100% - ${FADE}px), transparent)`
    : more.right
      ? `linear-gradient(to right, #000 calc(100% - ${FADE}px), transparent)`
      : more.left
        ? `linear-gradient(to right, transparent, #000 ${FADE}px)`
        : undefined

  return (
    <div
      ref={scrollerRef}
      data-more-left={more.left ? '1' : '0'}
      data-more-right={more.right ? '1' : '0'}
      className="strip-scroll overflow-x-auto"
      style={mask ? { WebkitMaskImage: mask, maskImage: mask } : undefined}
      {...rest}
    >
      <div className={`relative w-max min-w-full ${className}`}>
        <span ref={startRef} aria-hidden className="pointer-events-none absolute left-0 top-0 h-full w-px" />
        {children}
        <span ref={endRef} aria-hidden className="pointer-events-none absolute right-0 top-0 h-full w-px" />
      </div>
    </div>
  )
}
