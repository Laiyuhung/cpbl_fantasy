'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { standingsTieDetail } from '@/lib/shared/tieNoteText'

// 戰績表同分說明：隊名後面一個黃色「!」，點開才看「誰前誰後、為什麼」。
// 視窗用 portal 掛在 body、依按鈕位置定位（表格外層有 overflow，不用 portal 會被切掉）；
// 點外面、按 Esc、捲動或視窗縮放都會關閉。沒有說明項目時什麼都不畫。
const PANEL_W = 288

export default function TieNotePopover({ items, teamName }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const btn = useRef(null)
  const panel = useRef(null)
  const id = useId()

  const place = () => {
    const el = btn.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const left = Math.min(Math.max(8, r.left + r.width / 2 - PANEL_W / 2), window.innerWidth - PANEL_W - 8)
    const spaceBelow = window.innerHeight - r.bottom
    const above = spaceBelow < 240 && r.top > spaceBelow // 下面放不下、上面比較寬 → 往上開
    setPos({ left, top: above ? r.top - 8 : r.bottom + 8, above })
  }

  useEffect(() => {
    if (!open) return undefined
    place()
    const raf = requestAnimationFrame(place) // 點開當下版面可能還在微調（圖片、載入中的區塊）→ 下一幀再校正一次位置
    const close = () => setOpen(false)
    const onDown = (e) => { if (!panel.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  if (!items || items.length === 0) return null

  return (
    <>
      <button
        ref={btn}
        type="button"
        data-testid="tie-note-btn"
        aria-label={`${teamName} 的同分說明`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title="同分說明（點一下查看）"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }}
        className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-amber-400 text-[11px] font-black leading-none text-slate-900 shadow-sm transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 active:scale-95"
      >
        !
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={`${teamName} 的同分說明`}
          data-testid="tie-note-panel"
          style={{ position: 'fixed', left: pos.left, top: pos.top, width: PANEL_W, transform: pos.above ? 'translateY(-100%)' : undefined }}
          className="z-[100100] rounded-xl border border-amber-300/60 bg-white p-3 text-left shadow-2xl dark:border-amber-400/30 dark:bg-slate-900"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-black text-slate-900 dark:text-white">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-[10px] font-black text-slate-900" aria-hidden="true">!</span>
              同勝率的排序說明
            </span>
            <button type="button" aria-label="關閉" onClick={() => { setOpen(false); btn.current?.focus() }} className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
          <div className="space-y-3">
            {items.map((it, i) => {
              const ahead = it.role === 'ahead'
              const aName = ahead ? teamName : it.other // 排在前面的隊
              const bName = ahead ? it.other : teamName // 排在後面的隊
              const d = standingsTieDetail(it.note, aName, bName)
              if (!d) return null
              return (
                <div key={i} className="rounded-lg bg-amber-50 p-2.5 dark:bg-amber-400/10">
                  <p className="text-xs font-bold leading-snug text-slate-800 dark:text-slate-100">
                    {it.note.step === 'tied'
                      ? <>與 <b>{it.other}</b> 名次並列</>
                      : ahead ? <>排在 <b>{it.other}</b> 前面</> : <>排在 <b>{it.other}</b> 後面</>}
                    <span className="ml-1 font-semibold text-amber-700 dark:text-amber-300">（比 {d.rule}）</span>
                  </p>
                  {d.values && (
                    <div className="mt-2 grid grid-cols-2 gap-2 text-center">
                      {[[aName, d.values[0]], [bName, d.values[1]]].map(([n, v], k) => (
                        <div key={k} className={`rounded-md px-2 py-1.5 ${k === 0 ? 'bg-emerald-500/15' : 'bg-slate-200/70 dark:bg-white/10'}`}>
                          <div className="truncate text-[10px] font-semibold text-slate-500 dark:text-slate-400">{n}{k === 0 ? '（前）' : '（後）'}</div>
                          <div className="font-mono text-sm font-black tabular-nums text-slate-900 dark:text-white">{v}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mt-2 text-[11px] leading-snug text-slate-600 dark:text-slate-300">{d.detail}</p>
                </div>
              )
            })}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
