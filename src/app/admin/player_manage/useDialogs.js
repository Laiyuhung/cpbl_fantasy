'use client'
// 球員管理頁自己的互動視窗：取代瀏覽器內建的 alert / confirm（樣式跟著網站、深淺色、手機都正常）。
//   askConfirm({ title, message, items, warning, confirmLabel, danger }) → Promise<boolean>
//   showNotice(message, { title, tone, onClose })   錯誤／提醒，要按「知道了」
//   showToast(text)                                 成功訊息，幾秒後自己消失
//   askChoice({ title, message, options: [{ value, label, description }] }) → Promise<value | null>
//   askSelect({ title, message, options: [{ value, label }], placeholder, confirmLabel, warning, initial }) → Promise<value | null>
// 把回傳的 dialogs 放進頁面的 JSX 就會顯示。
import Dropdown from '@/components/Dropdown'
import { useCallback, useEffect, useRef, useState } from 'react'
import ModalShell, { MODAL_GHOST_BTN, MODAL_PRIMARY_BTN } from '@/components/ModalShell'

const DANGER_BTN = 'inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-2 text-sm font-bold text-white shadow-lg shadow-red-600/20 transition-colors hover:bg-red-500 disabled:opacity-50'
// 比頁面上的編輯視窗（z-50）和 ModalShell 預設值都高，才不會被蓋住
const DIALOG_Z = 'z-[100060]'

export default function useDialogs() {
  const [confirmState, setConfirmState] = useState(null)
  const [notice, setNotice] = useState(null)
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)

  // resolve / onClose 放在 ref，不在 setState 的更新函式裡呼叫（更新函式可能被重複執行）
  const resolveRef = useRef(null)
  const noticeCloseRef = useRef(null)

  const askConfirm = useCallback((opts) => new Promise((resolve) => { resolveRef.current = resolve; setConfirmState(opts) }), [])
  const answer = useCallback((value) => { const r = resolveRef.current; resolveRef.current = null; setConfirmState(null); r?.(value) }, [])

  // 二選一／多選一（askChoice）與「選一個值」（askSelect）：回傳選到的值，取消回傳 null
  const [promptState, setPromptState] = useState(null)
  const promptRef = useRef(null)
  const [promptValue, setPromptValue] = useState('')
  const askChoice = useCallback((opts) => new Promise((resolve) => { promptRef.current = resolve; setPromptState({ kind: 'choice', ...opts }) }), [])
  const askSelect = useCallback((opts) => new Promise((resolve) => { promptRef.current = resolve; setPromptValue(opts.initial || ''); setPromptState({ kind: 'select', ...opts }) }), [])
  const answerPrompt = useCallback((value) => { const r = promptRef.current; promptRef.current = null; setPromptState(null); r?.(value) }, [])

  const showNotice = useCallback((message, opts = {}) => { noticeCloseRef.current = opts.onClose || null; setNotice({ message, ...opts }) }, [])
  const closeNotice = useCallback(() => { const f = noticeCloseRef.current; noticeCloseRef.current = null; setNotice(null); f?.() }, [])

  const showToast = useCallback((text) => {
    clearTimeout(toastTimer.current)
    setToast({ text, id: Date.now() })
    toastTimer.current = setTimeout(() => setToast(null), 2600)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const dialogs = (
    <>
      <ModalShell
        isOpen={!!confirmState}
        onClose={() => answer(false)}
        title={confirmState?.title || '請確認'}
        maxWidth="max-w-md"
        zIndex={DIALOG_Z}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" data-testid="confirm-cancel" onClick={() => answer(false)} className={MODAL_GHOST_BTN}>取消</button>
            <button type="button" data-testid="confirm-ok" onClick={() => answer(true)} className={confirmState?.danger ? DANGER_BTN : MODAL_PRIMARY_BTN}>{confirmState?.confirmLabel || '確定'}</button>
          </div>
        }
      >
        <div data-testid="confirm-dialog" className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
          {confirmState?.message && <p className="leading-relaxed">{confirmState.message}</p>}
          {confirmState?.items?.length > 0 && (
            <ul data-testid="confirm-items" className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-white/10 dark:border-white/10">
              {confirmState.items.map((it) => (
                <li key={it.label} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span>{it.label}</span>
                  <span className="shrink-0 font-bold tabular-nums text-slate-900 dark:text-white">{it.count} 筆</span>
                </li>
              ))}
            </ul>
          )}
          {confirmState?.warning && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{confirmState.warning}</p>
          )}
        </div>
      </ModalShell>

      <ModalShell
        isOpen={!!promptState}
        onClose={() => answerPrompt(null)}
        title={promptState?.title || '請選擇'}
        maxWidth="max-w-md"
        zIndex={DIALOG_Z}
        footer={promptState?.kind === 'select' ? (
          <div className="flex justify-end gap-2">
            <button type="button" data-testid="prompt-cancel" onClick={() => answerPrompt(null)} className={MODAL_GHOST_BTN}>取消</button>
            <button type="button" data-testid="prompt-ok" disabled={!promptValue} onClick={() => answerPrompt(promptValue)} className={MODAL_PRIMARY_BTN}>{promptState?.confirmLabel || '確定'}</button>
          </div>
        ) : (
          <div className="flex justify-end"><button type="button" data-testid="prompt-cancel" onClick={() => answerPrompt(null)} className={MODAL_GHOST_BTN}>取消</button></div>
        )}
      >
        <div data-testid="prompt-dialog" className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
          {promptState?.message && <p className="leading-relaxed">{promptState.message}</p>}
          {promptState?.kind === 'choice' && (
            <div className="space-y-2">
              {promptState.options.map((o) => (
                <button key={o.value} type="button" data-testid={`choice-${o.value}`} onClick={() => answerPrompt(o.value)}
                  className="block w-full rounded-xl border border-slate-300 px-4 py-3 text-left transition-colors hover:border-cyan-500 hover:bg-cyan-50 dark:border-white/15 dark:hover:border-cyan-400 dark:hover:bg-cyan-500/10">
                  <span className="block font-bold text-slate-900 dark:text-white">{o.label}</span>
                  {o.description && <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{o.description}</span>}
                </button>
              ))}
            </div>
          )}
          {promptState?.kind === 'select' && (
            <Dropdown data-testid="prompt-select" value={promptValue} onChange={(e) => setPromptValue(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:ring-2 focus:ring-cyan-500/60 dark:border-slate-700 dark:bg-slate-800/60 dark:text-white">
              <option value="">{promptState.placeholder || '請選擇'}</option>
              {promptState.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Dropdown>
          )}
          {promptState?.warning && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">{promptState.warning}</p>
          )}
        </div>
      </ModalShell>

      <ModalShell
        isOpen={!!notice}
        onClose={closeNotice}
        title={notice?.title || (notice?.tone === 'info' ? '提醒' : '無法完成')}
        maxWidth="max-w-md"
        zIndex={DIALOG_Z}
        footer={<div className="flex justify-end"><button type="button" data-testid="notice-ok" onClick={closeNotice} className={MODAL_PRIMARY_BTN}>知道了</button></div>}
      >
        <p data-testid="notice-dialog" className="whitespace-pre-line text-sm leading-relaxed text-slate-700 dark:text-slate-200">{notice?.message}</p>
      </ModalShell>

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[100070] flex justify-center px-4">
          <div key={toast.id} data-testid="toast" role="status" className="rounded-full bg-slate-900 px-5 py-2.5 text-sm font-bold text-white shadow-2xl ring-1 ring-white/10 dark:bg-white dark:text-slate-900">{toast.text}</div>
        </div>
      )}
    </>
  )

  return { askConfirm, askChoice, askSelect, showNotice, showToast, dialogs }
}
