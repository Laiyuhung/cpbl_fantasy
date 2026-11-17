'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

const EXIT_DURATION = 250

/**
 * 認證頁面共用的 Toast：彈性下滑進場、上浮淡出退場、底部倒數進度條。
 * type: 'success' | 'error'
 */
export default function AuthToast({ show, message, type = 'success', duration = 3000, onClose }) {
  const [leaving, setLeaving] = useState(false)
  const [mounted, setMounted] = useState(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!show) return
    setLeaving(false)
    const exitTimer = setTimeout(() => setLeaving(true), Math.max(duration - EXIT_DURATION, 0))
    const closeTimer = setTimeout(() => onCloseRef.current?.(), duration)
    return () => {
      clearTimeout(exitTimer)
      clearTimeout(closeTimer)
    }
  }, [show, message, duration])

  // 用 portal 掛到 body：若渲染在有 backdrop-filter 的卡片裡，
  // position: fixed 會變成相對卡片定位，位置會跑掉
  if (!show || !mounted) return null

  const isError = type === 'error'

  return createPortal(
    <div className={`fixed top-6 left-1/2 z-[100] ${leaving ? 'animate-toast-out' : 'animate-toast-in'}`}>
      <div
        className={`relative overflow-hidden rounded-xl border shadow-2xl backdrop-blur-md bg-white/95 dark:bg-slate-900/95 px-5 py-3.5 flex items-center gap-3 min-w-[260px] max-w-[90vw] ${
          isError ? 'border-red-400/50 dark:border-red-500/40' : 'border-emerald-400/50 dark:border-emerald-500/40'
        }`}
      >
        <span
          className={`flex items-center justify-center w-7 h-7 rounded-full shrink-0 ${
            isError
              ? 'bg-red-500/15 text-red-600 dark:bg-red-500/20 dark:text-red-400'
              : 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400'
          }`}
        >
          {isError ? (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          )}
        </span>
        <span className="text-sm font-semibold text-slate-900 dark:text-white">{message}</span>
        <span
          className={`absolute bottom-0 left-0 h-0.5 w-full animate-progress-bar ${
            isError ? 'bg-red-400/70' : 'bg-emerald-400/70'
          }`}
          style={{ animationDuration: `${duration}ms` }}
        />
      </div>
    </div>,
    document.body
  )
}
