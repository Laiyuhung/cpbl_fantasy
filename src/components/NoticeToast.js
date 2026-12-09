'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// 全站共用的結果提示（取代各頁各自寫的綠框／紅框／alert）。
// 淺色：白底＋彩色細框；深色：深藍黑底＋彩色細框。出現時由上方滑下、離開時往上淡出。
//   type：'success' 成功（綠）｜'error' 失敗（紅）｜'drop' 釋出／警示（玫瑰紅，但是勾勾圖示）｜'info' 一般提醒（青）
//   moves：[{ name, from, to }]，列出球員位置變動；to 為 'DROP' 顯示紅色「Drop」
// 這是「受控」元件：show 由呼叫端的狀態決定（呼叫端自己的計時器關閉），這裡只負責樣式與進出場動畫。

const EXIT_MS = 250

const THEME = {
  success: {
    frame: 'border-emerald-300 dark:border-emerald-500/40',
    badge: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300',
    icon: 'M5 13l4 4L19 7',
  },
  error: {
    frame: 'border-red-300 dark:border-red-500/40',
    badge: 'bg-red-100 text-red-600 dark:bg-red-500/20 dark:text-red-300',
    icon: 'M6 18L18 6M6 6l12 12',
  },
  drop: {
    frame: 'border-rose-300 dark:border-rose-500/40',
    badge: 'bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300',
    icon: 'M5 13l4 4L19 7',
  },
  info: {
    frame: 'border-cyan-300 dark:border-cyan-500/40',
    badge: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300',
    icon: 'M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  },
}

const chipCls = (pos) => {
  const base = 'inline-flex min-w-[2.5rem] items-center justify-center rounded-md px-2 py-0.5 text-xs font-black'
  if (pos === 'DROP') return `${base} bg-rose-500 text-white`
  if (pos === 'BN') return `${base} bg-slate-200 text-slate-700 dark:bg-slate-600 dark:text-slate-100`
  if (pos === 'NA') return `${base} bg-amber-200 text-amber-900 dark:bg-amber-400 dark:text-slate-900`
  return `${base} bg-cyan-100 text-cyan-800 dark:bg-cyan-400 dark:text-slate-950`
}

export default function NoticeToast({ show, type = 'success', title, message, subtitle, moves, details, onClose }) {
  const [mounted, setMounted] = useState(false)
  const [visible, setVisible] = useState(false)
  const [leaving, setLeaving] = useState(false)
  // 離開動畫期間內容可能已被呼叫端清掉，所以保留最後一次顯示的內容
  const [snap, setSnap] = useState({ type, title, message, subtitle, moves, details })

  useEffect(() => { setMounted(true) }, [])

  useEffect(() => {
    if (show) {
      setSnap({ type, title, message, subtitle, moves, details })
      setVisible(true)
      setLeaving(false)
      return undefined
    }
    if (!visible) return undefined
    setLeaving(true)
    const t = setTimeout(() => { setVisible(false); setLeaving(false) }, EXIT_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, type, title, message, subtitle, moves, details])

  if (!mounted || !visible) return null

  const th = THEME[snap.type] || THEME.success
  const hasList = (snap.moves && snap.moves.length > 0) || (snap.details && snap.details.length > 0)

  return createPortal(
    <div className={`pointer-events-none fixed left-1/2 top-6 z-[100300] w-[92vw] max-w-md ${leaving ? 'animate-toast-out' : 'animate-toast-in'}`}>
      <div className={`pointer-events-auto rounded-2xl border bg-white/95 p-4 shadow-2xl backdrop-blur-md dark:bg-slate-900/95 ${th.frame}`} role="status">
        <div className="flex items-start gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${th.badge}`}>
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d={th.icon} />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            {snap.title && <div className="text-base font-black text-slate-900 dark:text-white">{snap.title}</div>}
            {snap.message && <div className={`break-words text-sm text-slate-700 dark:text-slate-200 ${snap.title ? 'mt-0.5' : 'font-semibold'}`}>{snap.message}</div>}
            {snap.subtitle && <div className="mt-0.5 text-xs font-semibold text-slate-500 dark:text-slate-400">{snap.subtitle}</div>}
          </div>
          {onClose && (
            <button onClick={onClose} className="shrink-0 text-slate-400 transition-colors hover:text-slate-700 dark:hover:text-white" aria-label="關閉">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          )}
        </div>

        {hasList && (
          <div className="mt-3 max-h-[45vh] space-y-1.5 overflow-y-auto border-t border-slate-200 pt-3 dark:border-white/10">
            {(snap.moves || []).map((m, i) => (
              <div key={i} className="flex items-center justify-between gap-4 rounded-xl bg-slate-100 px-3 py-2 dark:bg-white/10">
                <span className="min-w-0 break-words text-sm font-bold text-slate-900 dark:text-white">{m.name}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {m.from && <span className={`${chipCls(m.from)} opacity-70`}>{m.from}</span>}
                  <span className="text-slate-400 dark:text-white/60">→</span>
                  <span className={chipCls(m.to)}>{m.to === 'DROP' ? 'Drop' : m.to}</span>
                </span>
              </div>
            ))}
            {(snap.details || []).map((line, i) => (
              <div key={`d${i}`} className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400 dark:bg-white/50" />
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
