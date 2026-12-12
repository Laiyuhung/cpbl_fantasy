'use client'

import { Children, Fragment, isValidElement, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/shared/utils'

// 全站共用的自製下拉選單（取代原生 <select>）。
// 用法一（像原生 select 一樣，整站直接把 <select>…</select> 換成 <Dropdown>…</Dropdown> 就能用）：
//   <Dropdown value={v} onChange={(e) => set(e.target.value)} className="..."><option value="a">A</option>…</Dropdown>
//   onChange 收到 { target: { value, name } }；支援 disabled、data-testid、id、title、name、<option disabled>。
// 用法二：<Dropdown value={v} onChange={(value) => …} options={[…]} />（這種寫法 onChange 直接收到值）
//   options：[{ value, label, hint? }]；label 太長會截成單行（滑鼠停上去看完整），選單面板用 portal 擺在 body，不會被卡片裁掉。
//   鍵盤：↑↓ 移動、Enter 選取、Esc 關閉、Home／End 跳頭尾；點外面或捲動／縮放視窗會關閉。
// 把 <option> 子元素（可能是陣列、Fragment、map 出來的）整理成 [{ value, label, disabled }]
function optionsFromChildren(children) {
  const out = []
  const walk = (nodes) => Children.forEach(nodes, (node) => {
    if (!isValidElement(node)) return
    if (node.type === Fragment) { walk(node.props.children); return }
    if (node.type !== 'option') return
    const label = Children.toArray(node.props.children).map(c => (typeof c === 'string' || typeof c === 'number' ? String(c) : '')).join('')
    out.push({ value: node.props.value ?? label, label, disabled: !!node.props.disabled })
  })
  walk(children)
  return out
}

export default function Dropdown({ value, onChange, options: optionsProp, children, placeholder = '請選擇…', className = '', disabled = false, ariaLabel, name, id, title, 'data-testid': testId }) {
  const legacy = !optionsProp
  const options = useMemo(() => optionsProp || optionsFromChildren(children), [optionsProp, children])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [rect, setRect] = useState(null)
  const btnRef = useRef(null)
  const listRef = useRef(null)

  const selected = useMemo(() => options.find(o => String(o.value) === String(value)), [options, value])

  const measure = () => {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom
    const up = below < 240 && r.top > below
    setRect({ left: r.left, width: r.width, top: r.bottom + 6, bottom: window.innerHeight - r.top + 6, up, maxH: Math.max(160, Math.min(320, (up ? r.top : below) - 16)) })
  }

  const openMenu = () => {
    if (disabled) return
    measure()
    setActive(Math.max(0, options.findIndex(o => String(o.value) === String(value))))
    setOpen(true)
  }
  const close = () => { setOpen(false); btnRef.current?.focus() }
  const pick = (o) => {
    if (o.disabled) return
    onChange?.(legacy ? { target: { value: String(o.value), name } } : o.value)
    setOpen(false); btnRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (!btnRef.current?.contains(e.target) && !listRef.current?.contains(e.target)) setOpen(false) }
    const onMove = (e) => { if (listRef.current?.contains(e.target)) return; setOpen(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [open])

  // 面板寬度跟著最長的選項走（短選項要完整顯示），渲染後再量實際寬度，超出畫面右緣就往左靠
  useEffect(() => {
    const el = listRef.current
    if (!open || !el || !rect) return
    el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - el.offsetWidth - 8))}px`
  }, [open, rect, options])

  // 選單面板在 body 底下：擋住它的 mousedown 往上傳，避免外層（日期選擇器、視窗…）的「點外面就關閉」誤判
  useEffect(() => {
    const el = listRef.current
    if (!open || !el) return undefined
    const stop = (e) => e.stopPropagation()
    el.addEventListener('mousedown', stop)
    return () => el.removeEventListener('mousedown', stop)
  }, [open, rect])

  useEffect(() => {
    if (open && active >= 0) listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const onKeyDown = (e) => {
    if (disabled) return
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openMenu() }
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(options.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options[active]) pick(options[active]) }
    else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        id={id}
        title={title}
        data-testid={testId}
        data-value={value}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
        className={cn(
          'flex min-w-0 items-center justify-between gap-2 rounded-xl border bg-slate-50 px-3 py-2 text-left text-sm text-slate-900 transition-colors focus:outline-none dark:bg-slate-800/80 dark:text-white',
          open ? 'border-cyan-500' : 'border-slate-200 hover:border-cyan-500/60 dark:border-white/10',
          disabled && 'cursor-not-allowed opacity-50',
          className
        )}
      >
        <span className={`min-w-0 flex-1 truncate ${selected && String(selected.value) !== '' ? '' : 'text-slate-400 dark:text-slate-500'}`} title={selected?.label}>
          {selected ? selected.label : placeholder}
        </span>
        <svg className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
      </button>

      {open && rect && typeof document !== 'undefined' && createPortal(
        <div
          ref={listRef}
          role="listbox"
          style={{ position: 'fixed', left: rect.left, minWidth: Math.max(rect.width, 144), width: 'max-content', maxWidth: 'min(28rem, calc(100vw - 16px))', ...(rect.up ? { bottom: rect.bottom } : { top: rect.top }) }}
          className="z-[100250] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-2xl dark:border-white/10 dark:bg-slate-900"
        >
          {options.length === 0 && <div className="px-3 py-2 text-sm text-slate-400">沒有可選項目</div>}
          {options.map((o, i) => {
            const isSel = String(o.value) === String(value)
            return (
              <button
                key={String(o.value)}
                type="button"
                role="option"
                aria-selected={isSel}
                data-i={i}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o)}
                disabled={o.disabled}
                className={`flex w-full ${o.disabled ? 'cursor-not-allowed opacity-40' : ''} items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${i === active ? 'bg-cyan-50 dark:bg-cyan-500/15' : ''} ${isSel ? 'font-bold text-cyan-700 dark:text-cyan-300' : 'text-slate-800 dark:text-slate-200'}`}
              >
                <span className="min-w-0 flex-1 truncate" title={o.label}>{o.label}</span>
                {o.hint && <span className="shrink-0 text-xs text-slate-400">{o.hint}</span>}
                {isSel && <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
              </button>
            )
          })}
        </div>,
        document.body
      )}
    </>
  )
}
