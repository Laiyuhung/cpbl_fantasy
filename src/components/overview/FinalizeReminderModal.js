'use client'

import { createPortal } from 'react-dom'

export default function FinalizeReminderModal({ onClose }) {
  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border shadow-2xl p-6 sm:p-7 bg-white border-amber-300 dark:bg-slate-900 dark:border-amber-500/40" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 shrink-0 rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300 flex items-center justify-center">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3m0 4h.01M10.29 3.86l-7.2 12.46A2 2 0 004.83 19h14.34a2 2 0 001.74-2.68l-7.2-12.46a2 2 0 00-3.42 0z" /></svg>
          </div>
          <div>
            <h3 className="text-lg font-black text-slate-900 dark:text-white">選秀前提醒</h3>
            <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              請提醒聯盟的<strong className="text-slate-900 dark:text-white">管理員</strong>到「聯盟設定」，開啟<strong className="text-amber-700 dark:text-amber-300">「鎖定隊伍名單」</strong>，否則選秀無法開始。
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end">
          <button onClick={onClose} className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black transition-colors shadow-lg shadow-amber-500/25">知道了</button>
        </div>
      </div>
    </div>,
    document.body
  )
}
