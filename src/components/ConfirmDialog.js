'use client'
// 全站共用的確認對話框（取代瀏覽器內建的 confirm()）。受控：open 由呼叫端決定。
//   <ConfirmDialog open={!!target} title="取消 Waiver 申請" confirmText="確定取消" tone="danger"
//     busy={processing} onConfirm={...} onCancel={...}>內容</ConfirmDialog>
// 層級高於 ModalShell（z-[100050]），可以疊在其他視窗上；開著時 Esc 只關這個對話框。
import { useEffect } from 'react'
import { createPortal } from 'react-dom'

const TONE = {
  danger: 'bg-red-500 text-white hover:bg-red-400',
  primary: 'bg-cyan-500 text-slate-950 hover:bg-cyan-400',
}

export default function ConfirmDialog({ open, title, children, confirmText = '確定', cancelText = '返回', tone = 'primary', busy = false, onConfirm, onCancel }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      if (!busy) onCancel?.()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, busy, onCancel])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div className="fixed inset-0 z-[100200] flex items-center justify-center p-4" role="alertdialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={busy ? undefined : onCancel} />
      <div className="relative w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-slate-900">
        <h3 className="mb-3 text-lg font-black text-slate-900 dark:text-white">{title}</h3>
        <div className="mb-5 text-sm text-slate-700 dark:text-slate-200">{children}</div>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            disabled={busy}
            className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
          >
            {cancelText}
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${TONE[tone] || TONE.primary}`}
          >
            {busy ? '處理中…' : confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
