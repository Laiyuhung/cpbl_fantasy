'use client'
// 彈出視窗共用外殼：掛在 body（不受父層 backdrop-filter 影響）、Esc 可關閉、手機從下方升起。
// 標頭永遠是深色（跟側邊欄一致），內容區跟隨深／淺色主題。
import { useEffect } from 'react'
import { createPortal } from 'react-dom'

export const MODAL_PRIMARY_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-2 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none dark:disabled:bg-slate-700'
export const MODAL_GHOST_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10'

export default function ModalShell({
  isOpen,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-2xl',
  zIndex = 'z-[100050]',
  footer,
  children,
}) {
  useEffect(() => {
    if (!isOpen) return
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen, onClose])

  if (!isOpen || typeof document === 'undefined') return null

  return createPortal(
    <div className={`fixed inset-0 ${zIndex} flex items-end justify-center p-0 sm:items-center sm:p-4`} role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative flex max-h-[92vh] w-full ${maxWidth} flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900 sm:rounded-3xl`}>
        <div className="relative shrink-0 border-b border-beige-300 bg-beige-200 px-5 py-4 text-slate-900 dark:border-transparent dark:bg-slate-950 dark:text-white">
          <div className="pointer-events-none absolute -top-16 right-0 h-40 w-40 rounded-full bg-amber-400/25 blur-3xl dark:bg-cyan-500/20" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-black tracking-tight sm:text-xl">{title}</h2>
              {subtitle && <div className="mt-0.5 text-xs text-slate-600 [overflow-wrap:anywhere] dark:text-slate-400 sm:text-sm">{subtitle}</div>}
            </div>
            <button onClick={onClose} aria-label="關閉" className="-mr-1 shrink-0 rounded-full p-1.5 text-slate-500 transition-colors hover:bg-black/5 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">{children}</div>
        {footer && <div className="shrink-0 border-t border-slate-200 px-4 py-3 dark:border-white/10 sm:px-6">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}
