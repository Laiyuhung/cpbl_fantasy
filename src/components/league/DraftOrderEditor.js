'use client'
import { useEffect, useState } from 'react'
import { reorderDraft } from '@/lib/client/api/draft'
import { getMyManagerId } from '@/lib/client/currentUser'
import { errMsg } from '@/lib/client/clientError'
import { moveItem, sameOrder, normalizeDraftOrderType } from '@/lib/shared/draftSequence'

// 選秀順序（第 1 輪）預覽與「調整順位」模式（#503）。只有主委／共同管理員、選秀開始前才會用到這個元件。
//   · 平常：列出第 1 輪的順序；管理員可按「調整順位」進入編輯，「每輪隨機」的聯盟另有「重新亂排」。
//   · 編輯模式：每列有上移／下移按鈕（行動版好按，不用拖曳），按「儲存」才送出；有未儲存的變更時離開頁面會提醒。
//   · 蛇形、線性：調整第 1 輪，其他輪依規則連動；每輪隨機：只調整第 1 輪，其他輪保持原樣；重新亂排＝所有輪重新隨機。
// firstRound：[{ manager_id, nickname }]（依 pick_number）；onSaved：儲存成功後請父層重新讀取順序。
const ROW = 'flex items-center gap-3 rounded-lg px-3 py-2'
const ICON_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-lg font-bold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10'
const BTN = 'inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50'

export default function DraftOrderEditor({ leagueId, firstRound, orderType, canEdit, onSaved }) {
  const type = normalizeDraftOrderType(orderType)
  const baseline = firstRound.map((m) => m.manager_id)
  const [editing, setEditing] = useState(false)
  const [list, setList] = useState(firstRound)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmReshuffle, setConfirmReshuffle] = useState(false)
  const dirty = editing && !sameOrder(list.map((m) => m.manager_id), baseline)

  // 有未儲存的變更時，離開頁面（關閉分頁、重新整理）會提醒
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const shown = editing ? list : firstRound
  const start = () => { setList(firstRound); setError(''); setNotice(''); setEditing(true) }
  const cancel = () => { setEditing(false); setError('') }

  const save = async () => {
    setSaving(true); setError('')
    try {
      await reorderDraft(leagueId, getMyManagerId() || undefined, { managerOrder: list.map((m) => m.manager_id) })
      setEditing(false)
      setNotice('選秀順位已更新，已通知所有成員。')
      await onSaved?.()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const reshuffle = async () => {
    setConfirmReshuffle(false); setSaving(true); setError(''); setNotice('')
    try {
      await reorderDraft(leagueId, getMyManagerId() || undefined, { reshuffle: true })
      setNotice('已重新亂排所有輪的選秀順位，已通知所有成員。')
      await onSaved?.()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div data-testid="draft-order-edit-block">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-900 dark:text-white">{editing ? '調整順位（第 1 輪）' : type === 'random' ? '選秀順序（第 1 輪，隨機產生）' : '選秀順序（隨機產生）'}</p>
        {canEdit && !editing && (
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="draft-order-edit" onClick={start} disabled={saving} className={`${BTN} border border-cyan-500/40 bg-cyan-500/10 text-cyan-800 hover:bg-cyan-500/20 dark:text-cyan-200`}>調整順位</button>
            {type === 'random' && (
              <button type="button" data-testid="draft-order-reshuffle" onClick={() => setConfirmReshuffle(true)} disabled={saving} className={`${BTN} border border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-200`}>重新亂排</button>
            )}
          </div>
        )}
      </div>

      {editing && (
        <p data-testid="draft-order-edit-hint" className="mb-2 rounded-xl bg-amber-500/10 px-4 py-2.5 text-xs leading-relaxed text-amber-900 dark:text-amber-100 sm:text-sm">
          {type === 'random'
            ? '用 ▲▼ 調整第 1 輪的順序；其他輪維持原樣，不會重新排。要全部重排請先取消，再按「重新亂排」。'
            : '用 ▲▼ 調整第 1 輪的順序，其他輪會依規則連動。'}
          按「儲存」後才會生效，並通知所有成員。
          {dirty && <strong className="ml-1" data-testid="draft-order-dirty">尚未儲存。</strong>}
        </p>
      )}

      <ol className="space-y-1 rounded-xl border border-slate-200 p-2 dark:border-white/10">
        {shown.map((item, i) => (
          <li key={item.manager_id} data-testid="draft-order-row" className={ROW}>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-300 text-sm font-bold text-slate-600 dark:border-white/15 dark:text-slate-300">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-medium text-slate-900 dark:text-white">{item.nickname || '未知'}</span>
            {editing && (
              <span className="flex shrink-0 gap-1.5">
                <button type="button" data-testid={`draft-order-up-${i}`} aria-label={`${item.nickname || '這位玩家'}往前一位`} disabled={saving || i === 0} onClick={() => setList((cur) => moveItem(cur, i, -1))} className={ICON_BTN}>▲</button>
                <button type="button" data-testid={`draft-order-down-${i}`} aria-label={`${item.nickname || '這位玩家'}往後一位`} disabled={saving || i === shown.length - 1} onClick={() => setList((cur) => moveItem(cur, i, 1))} className={ICON_BTN}>▼</button>
              </span>
            )}
          </li>
        ))}
      </ol>

      {editing && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <button type="button" data-testid="draft-order-save" onClick={save} disabled={saving || !dirty} className={`${BTN} bg-cyan-500 text-slate-950 hover:bg-cyan-400 sm:min-w-[120px]`}>{saving ? '儲存中…' : '儲存'}</button>
          <button type="button" data-testid="draft-order-cancel" onClick={cancel} disabled={saving} className={`${BTN} border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10 sm:min-w-[120px]`}>取消</button>
        </div>
      )}
      {error && <p role="alert" data-testid="draft-order-error" className="mt-2 text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
      {notice && <p role="status" data-testid="draft-order-notice" className="mt-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">{notice}</p>}

      {confirmReshuffle && (
        <div role="dialog" aria-modal="true" aria-label="重新亂排確認" data-testid="draft-order-reshuffle-dialog" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-amber-300 bg-white p-6 text-slate-900 shadow-xl dark:border-amber-500/30 dark:bg-slate-900 dark:text-white">
            <h3 className="mb-2 text-lg font-black">要重新亂排選秀順位嗎？</h3>
            <p className="mb-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">所有輪的順序都會重新隨機排列（目前的順序會被取代），並通知所有成員。</p>
            <div className="flex gap-3">
              <button type="button" data-testid="draft-order-reshuffle-cancel" onClick={() => setConfirmReshuffle(false)} className={`${BTN} flex-1 border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10`}>取消</button>
              <button type="button" data-testid="draft-order-reshuffle-confirm" onClick={reshuffle} className={`${BTN} flex-1 bg-amber-500 text-slate-950 hover:bg-amber-400`}>確定重新亂排</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
