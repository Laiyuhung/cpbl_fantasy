'use client'
// 表格儲存格：在儲存格上「點兩下」就變成輸入框／下拉選單，直接修改並儲存。
//   文字欄位：Enter 或點到別處＝儲存，Esc＝取消；下拉選單：選了就儲存，Esc 或點到別處＝取消。
//   onSave(新值) 要回傳 Promise<{ error?: string }>；有 error 就留在編輯狀態並顯示訊息，讓人可以修正或按 Esc。
import { useEffect, useRef, useState } from 'react'

const FIELD = 'rounded-md border border-cyan-500 bg-white px-2 py-1 text-sm text-slate-900 outline-none ring-2 ring-cyan-400/50 dark:bg-slate-800 dark:text-white'

export default function EditableCell({ value, display, onSave, type = 'text', options = [], validate, placeholder, className = '', title, testid }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef(null)
  const finished = useRef(false) // 已經儲存／取消過了，避免 Enter 之後 blur 又存一次

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus()
      if (type === 'text') inputRef.current.select()
    }
  }, [editing, type])

  const start = () => {
    if (editing || saving) return
    finished.current = false
    setDraft(value ?? '')
    setError('')
    setEditing(true)
  }
  const cancel = () => { finished.current = true; setEditing(false); setError('') }

  const commit = async (next) => {
    if (finished.current || saving) return
    const nextValue = type === 'text' ? String(next ?? '').trim() : next
    if (nextValue === String(value ?? '').trim() && type === 'text') { cancel(); return }
    if (type !== 'text' && nextValue === (value ?? '')) { cancel(); return }
    const problem = validate ? validate(nextValue) : null
    if (problem) { setError(problem); return }
    setSaving(true)
    const res = await onSave(nextValue)
    setSaving(false)
    if (res?.error) { setError(res.error); if (inputRef.current) inputRef.current.focus(); return }
    finished.current = true
    setEditing(false)
    setError('')
  }

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); cancel() }
    else if (e.key === 'Enter' && type === 'text') { e.preventDefault(); commit(draft) }
  }

  return (
    <td
      className={`${className} ${editing ? '' : 'cursor-text'}`}
      onDoubleClick={start}
      title={editing ? undefined : (title || '點兩下直接修改')}
      data-testid={testid}
      data-editing={editing ? '1' : '0'}
    >
      {editing ? (
        <div className="min-w-[8rem]">
          {type === 'select' ? (
            <select ref={inputRef} value={draft} disabled={saving} className={FIELD} data-testid="inline-input"
              onChange={(e) => { setDraft(e.target.value); commit(e.target.value) }} onKeyDown={onKeyDown} onBlur={() => { if (!saving) cancel() }}>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <input ref={inputRef} type="text" value={draft} disabled={saving} placeholder={placeholder} className={`${FIELD} w-full`} data-testid="inline-input"
              onChange={(e) => { setDraft(e.target.value); if (error) setError('') }} onKeyDown={onKeyDown} onBlur={() => { if (!saving) commit(draft) }} />
          )}
          {saving && <p className="mt-1 text-xs text-slate-400">儲存中…</p>}
          {error && <p data-testid="inline-error" className="mt-1 max-w-[16rem] whitespace-normal text-xs text-red-600 dark:text-red-400">{error}（Esc 取消）</p>}
        </div>
      ) : display}
    </td>
  )
}
