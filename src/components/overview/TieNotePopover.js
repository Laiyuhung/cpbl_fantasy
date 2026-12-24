'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { standingsTieDetail } from '@/lib/shared/tieNoteText'
import { placePopover } from '@/lib/client/popoverPlacement'

// 戰績表同分說明：隊名後面一個黃色「!」，點開才看「誰前誰後、為什麼」。
// 視窗用 portal 掛在 body、依按鈕位置定位（表格外層有 overflow，不用 portal 會被切掉）；
// 點外面、按 Esc、頁面捲動（面板自己的捲動不算）或視窗縮放都會關閉。沒有說明項目時什麼都不畫。
// 定位與高度限制見 lib/client/popoverPlacement.js（視窗再矮、再窄，面板都完整落在視窗內，內容多就在面板內捲動）。
// 鍵盤：Esc 一律關閉，但只有焦點在面板內或「!」上時才把焦點還給「!」（在別處的輸入框按 Esc 不搶焦點）；
// 面板開著時 Tab／Shift+Tab 只在面板內循環（面板本身＋關閉鈕）。面板 portal 在 body 尾端，不加陷阱的話
// Shift+Tab 會跳到頁面最後一個元素。只做這一層小陷阱，不處理 inert 或全頁。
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
    setPos(placePopover({ rect: el.getBoundingClientRect(), viewportW: window.innerWidth, viewportH: window.innerHeight, panelW: PANEL_W }))
  }

  useEffect(() => {
    if (!open) return undefined
    place()
    const raf = requestAnimationFrame(place) // 點開當下版面可能還在微調（圖片、載入中的區塊）→ 下一幀再校正一次位置
    const close = () => setOpen(false)
    // 面板自己內容的捲動不算（面板有 max-height，內容多時要能捲動閱讀）；頁面或其他區塊的捲動才關閉
    const onScroll = (e) => { if (panel.current && panel.current.contains(e.target)) return; setOpen(false) }
    const onDown = (e) => { if (!panel.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false) }
    // 捕獲階段：手機版的「!」外面包了會 stopPropagation 的 span（避免點「!」展開整列），
    // React 的 stopPropagation 會連原生事件一起擋在根容器，冒泡階段的 document 監聽就收不到 Esc
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      const active = document.activeElement
      const focusIsHere = !!active && (btn.current === active || !!panel.current?.contains(active))
      setOpen(false)
      if (focusIsHere) btn.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  // 焦點陷阱：只有面板本身（tabIndex=-1）與裡面的可聚焦元素（目前只有關閉鈕）
  const onPanelKeyDown = (e) => {
    if (e.key !== 'Tab' || !panel.current) return
    const focusables = panel.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    const active = document.activeElement
    if (focusables.length === 0) { e.preventDefault(); panel.current.focus(); return }
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (e.shiftKey && (active === first || active === panel.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }

  useEffect(() => { if (open && pos) panel.current?.focus({ preventScroll: true }) }, [open, !!pos]) // eslint-disable-line react-hooks/exhaustive-deps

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
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
          style={{ position: 'fixed', left: pos.left, width: pos.width, maxHeight: pos.maxHeight, overflowY: 'auto', ...(pos.above ? { bottom: pos.bottom } : { top: pos.top }) }}
          className="z-[100100] rounded-xl outline-none border border-amber-300/60 bg-white p-3 text-left shadow-2xl dark:border-amber-400/30 dark:bg-slate-900"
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
