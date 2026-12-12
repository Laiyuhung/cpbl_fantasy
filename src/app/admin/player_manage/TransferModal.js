'use client'
// 球員轉隊視窗：選新球隊、指定生效日（過去、今天、未來都可以），並看這位球員的轉隊紀錄、撤銷最近一次。
//   生效日 ≤ 今天：球隊馬上換；生效日在未來：到了那天才換（資料庫每天 00:05 自動處理）。
//   從生效日起，每日數據、陣容、賽程、未上場、鎖定規則都依新球隊顯示；生效日以前仍然是原球隊。
import Dropdown from '@/components/Dropdown'
import { useCallback, useEffect, useState } from 'react'
import ModalShell, { MODAL_GHOST_BTN, MODAL_PRIMARY_BTN } from '@/components/ModalShell'
import { errMsg } from '@/lib/client/clientError'

const TEAMS = ['統一獅', '富邦悍將', '樂天桃猿', '中信兄弟', '味全龍', '台鋼雄鷹']
const INPUT = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-transparent focus:ring-2 focus:ring-cyan-500/60 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/60 dark:text-white'
const LABEL = 'mb-1 block text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400'
const DANGER_BTN = 'inline-flex items-center justify-center gap-2 rounded-xl border border-red-500/40 px-3 py-2 text-sm font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-400/40 dark:text-red-300 dark:hover:bg-red-500/10'
const STATUS = {
  scheduled: { label: '預約中', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' },
  current: { label: '目前', cls: 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300' },
  past: { label: '過去', cls: 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400' },
}

const nextDay = (s) => new Date(new Date(`${s}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10)
const fmt = (s) => (s ? s.replace(/-/g, '/') : '')

export default function TransferModal({ player, onClose, onChanged, onEditInitial, showNotice, askConfirm, showToast }) {
  const [info, setInfo] = useState(null) // { today, history, can_cancel, latest_start }
  const [loadError, setLoadError] = useState('')
  const [team, setTeam] = useState('')
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const res = await fetch(`/api/admin/players/transfer?player_id=${player.player_id}`)
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || '讀取轉隊紀錄失敗')
      setInfo(data)
      // 預設生效日：今天；但有預約中的轉隊時，不能早於那一段的起始日，就預設為最早可選的那天
      const lastRow = (data.history || [])[(data.history || []).length - 1]
      const min = lastRow?.end_date && lastRow.end_date < data.today ? nextDay(lastRow.end_date) : lastRow && lastRow.start_date > '2000-01-01' ? nextDay(lastRow.start_date) : '2000-01-02'
      setDate((d) => d || (data.today >= min ? data.today : min))
    } catch (e) {
      setLoadError(errMsg(e))
    }
  }, [player.player_id])
  useEffect(() => { load() }, [load])

  const history = info?.history || []
  const last = history[history.length - 1] || null // 最近一段（目前或預約中）
  const released = !!info?.released // 目前是自由球員（已釋出）
  const lastTeam = released ? '' : (last?.team || player.team || '')
  const minDate = released ? nextDay(last.end_date) : last && last.start_date > '2000-01-01' ? nextDay(last.start_date) : '2000-01-02'
  const today = info?.today || ''
  const when = !date ? '' : date <= today ? (date === today ? '今天生效，球隊馬上換' : '過去的日期：球隊馬上換，過去那段時間的紀錄會補成新球隊') : `${fmt(date)} 才生效；在那之前仍然是${lastTeam}`

  const submit = async (e) => {
    e.preventDefault()
    setFormError('')
    if (!team) return setFormError(released ? '請選擇要簽進的球隊' : '請選擇新球隊')
    if (team === lastTeam) return setFormError(`這位球員${last?.start_date > today ? '（預約中）' : ''}已經是${team}`)
    if (!date) return setFormError('請選擇生效日')
    if (date < minDate) return setFormError(`生效日必須晚於目前這段的起始日（${fmt(last.start_date)}）。要改更早的日期，請先撤銷最近一次轉隊`)
    const ok = await askConfirm({
      title: `${player.name} 轉隊`,
      message: `${lastTeam || '（無球隊）'} → ${team}，${fmt(date)} 起生效。`,
      items: [],
      warning: date < today
        ? `生效日在過去：${fmt(date)} 起的每日數據、陣容、賽程會改依${team}顯示，請確認日期正確。`
        : date > today ? `${fmt(date)} 以前（含前一天）仍然是${lastTeam}；到了那天才會換成${team}。` : null,
      confirmLabel: '登錄轉隊',
    })
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/players/transfer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: player.player_id, new_team: team, effective_date: date, note }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || '轉隊失敗')
      showToast(data.immediate ? '已轉隊' : `已預約，${fmt(date)} 生效`)
      onChanged()
      onClose()
    } catch (err) {
      showNotice(errMsg(err), { title: '轉隊失敗' })
    } finally { setBusy(false) }
  }

  const release = async () => {
    setFormError('')
    const ok = await askConfirm({
      title: `${player.name} 設為自由球員`,
      message: `${lastTeam || '（無球隊）'} → 自由球員（無球隊），即日起生效。`,
      items: [],
      warning: '他從今天起沒有球隊、沒有比賽。聯盟內的持有關係不受影響。之後要簽進球隊，請用「轉隊」。',
      confirmLabel: '設為自由球員', danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/players/transfer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: player.player_id, release: true, note }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || '設定失敗')
      showToast('已設為自由球員')
      onChanged()
      onClose()
    } catch (err) {
      showNotice(errMsg(err), { title: '設為自由球員失敗' })
    } finally { setBusy(false) }
  }

  const cancelLast = async () => {
    const wasRelease = !!last?.end_date
    const ok = await askConfirm({
      title: wasRelease ? '撤銷「設為自由球員」' : '撤銷最近一次轉隊',
      message: wasRelease ? `撤銷後，${last.team} 的紀錄恢復為目前所屬球隊。` : `撤銷「${last.team}（${fmt(last.start_date)} 起）」，這位球員會回到${history[history.length - 2]?.team || '上一支球隊'}。`,
      items: [],
      warning: last.start_date <= today ? '這次轉隊已經生效，撤銷後，生效日之後的每日數據、陣容、賽程會改回依原球隊顯示。' : null,
      confirmLabel: '撤銷', danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/players/transfer?player_id=${player.player_id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || '撤銷失敗')
      showToast('已撤銷')
      onChanged()
      await load()
    } catch (err) {
      showNotice(errMsg(err), { title: '撤銷失敗' })
    } finally { setBusy(false) }
  }

  return (
    <ModalShell isOpen onClose={onClose} title={`轉隊：${player.name}`} subtitle={`目前球隊：${player.team || '（自由球員・無球隊）'}${info?.release_scheduled ? `　→ 自由球員（${fmt(nextDay(info.release_scheduled))} 起）` : ''}${last?.start_date > today ? `　→ ${last.team}（${fmt(last.start_date)} 起）` : ''}`} maxWidth="max-w-lg" zIndex="z-[100040]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {info?.can_cancel && !last?.end_date
            ? <button type="button" data-testid="transfer-cancel-last" onClick={cancelLast} disabled={busy} className={DANGER_BTN}>撤銷最近一次轉隊</button>
            : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className={MODAL_GHOST_BTN}>關閉</button>
            <button type="submit" form="transfer-form" data-testid="transfer-submit" disabled={busy || !info} className={MODAL_PRIMARY_BTN}>{busy ? '處理中…' : released ? '簽進球隊' : '登錄轉隊'}</button>
          </div>
        </div>
      }
    >
      <div data-testid="transfer-modal" className="space-y-5 text-sm text-slate-700 dark:text-slate-200">
        {loadError && <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{loadError}</p>}
        <form id="transfer-form" onSubmit={submit} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL} htmlFor="transfer-team">{released ? '簽進球隊' : '新球隊'}</label>
              <Dropdown id="transfer-team" data-testid="transfer-team" value={team} onChange={(e) => { setTeam(e.target.value); setFormError('') }} className={INPUT}>
                <option value="">選擇球隊</option>
                {TEAMS.filter((t) => t !== lastTeam).map((t) => <option key={t} value={t}>{t}</option>)}
              </Dropdown>
            </div>
            <div>
              <label className={LABEL} htmlFor="transfer-date">生效日</label>
              <input id="transfer-date" data-testid="transfer-date" type="date" min={minDate} value={date} onChange={(e) => { setDate(e.target.value); setFormError('') }} className={INPUT} />
            </div>
          </div>
          {!released && !info?.release_scheduled && (
            <button type="button" data-testid="transfer-release" onClick={release} disabled={busy || !info} className={DANGER_BTN}>設為自由球員（無球隊）</button>
          )}
          <p data-testid="transfer-when" className="min-h-[1.25rem] text-xs text-slate-500 dark:text-slate-400">{when}</p>
          <div>
            <label className={LABEL} htmlFor="transfer-note">備註（選填）</label>
            <input id="transfer-note" data-testid="transfer-note" type="text" maxLength={100} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：中職官方公告交易" className={INPUT} />
          </div>
          {formError && <p data-testid="transfer-error" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}
        </form>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">轉隊紀錄</h3>
            {onEditInitial && <button type="button" data-testid="transfer-edit-initial" onClick={async () => { await onEditInitial(); await load() }} className="text-xs font-semibold text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-300">更正初始球隊</button>}
          </div>
          {!info && !loadError ? <p className="text-xs text-slate-400">載入中…</p> : (
            <ul data-testid="transfer-history" className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-white/10 dark:border-white/10">
              {[...history].reverse().map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                  <span className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS[h.status].cls}`}>{STATUS[h.status].label}</span>
                    <b className="text-slate-900 dark:text-white">{h.team}</b>
                    {h.note && h.note !== '轉隊' && !/^(初始|新增球員|轉隊（同日更正）)/.test(h.note) && <span className="text-xs text-slate-400">{h.note}</span>}
                  </span>
                  <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {h.start_date <= '2000-01-01' ? '一開始就在這隊' : `${fmt(h.start_date)} 起`}{h.end_date ? ` ～ ${fmt(h.end_date)}` : ''}
                  </span>
                </li>
              ))}
              {history.length === 0 && <li className="px-3 py-2 text-xs text-slate-400">沒有紀錄</li>}
            </ul>
          )}
        </div>
      </div>
    </ModalShell>
  )
}
