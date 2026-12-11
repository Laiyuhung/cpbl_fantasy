'use client'

import { useCallback, useEffect, useState } from 'react'
import PlayerLink from '@/components/PlayerLink'
import ModalShell, { MODAL_PRIMARY_BTN } from '@/components/ModalShell'

// 加入審核面板（聯盟管理員／共同管理員看得到；一律顯示：不需審核／目前沒有申請／待審清單）
export default function JoinRequestsPanel({ leagueId, onMembersChanged }) {
  const [requests, setRequests] = useState([])
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState('')
  const [requiresApproval, setRequiresApproval] = useState(null)
  const [done, setDone] = useState(null) // { ok, text }：處理完的結果提示

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/league/${leagueId}/join-requests`)
      const data = await res.json()
      if (res.ok && data.success) { setRequests(data.requests || []); setRequiresApproval(Boolean(data.requires_approval)) }
    } catch { /* 忽略：下次重新載入再試 */ }
  }, [leagueId])

  useEffect(() => { load() }, [load])

  const decide = async (id, action) => {
    const who = requests.find((r) => r.id === id)?.name || '這位玩家'
    setBusyId(id); setError(''); setDone(null)
    try {
      const res = await fetch(`/api/league/${leagueId}/join-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: id, action }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) setError(data.error || '處理失敗')
      else if (action === 'approve') {
        setDone({ ok: true, title: '已核准加入', text: `已核准「${who}」，他現在是聯盟成員，成員名單已更新。` })
        window.dispatchEvent(new Event('leagues-changed'))
        onMembersChanged?.()
      } else {
        setDone({ ok: false, title: '已拒絕申請', text: `已拒絕「${who}」的加入申請，系統會通知對方。` })
      }
    } catch {
      setError('處理失敗，請稍後再試')
    } finally {
      setBusyId(null)
      load()
    }
  }

  if (requiresApproval === null) return null

  return (
    <section data-testid="join-review" className="rounded-2xl border border-amber-300/60 bg-amber-50 p-4 sm:p-5 dark:border-amber-400/30 dark:bg-amber-500/10">
      <h3 className="mb-3 text-sm font-bold text-amber-900 dark:text-amber-200">加入審核{requiresApproval ? `（${requests.length}）` : ''}</h3>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {!requiresApproval && requests.length === 0 && <p data-testid="join-review-off" className="text-sm text-slate-600 dark:text-slate-300">此聯盟無須審核，玩家從公開聯盟頁可直接加入。（要開啟審核，到聯盟設定的「加入需管理員審核」。）</p>}
      {requiresApproval && requests.length === 0 && <p data-testid="join-review-empty" className="text-sm text-slate-600 dark:text-slate-300">目前無玩家申請加入。</p>}
      <ul className="space-y-2" data-testid="join-review-list">
        {requests.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/80 px-3 py-2 dark:bg-white/5">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-900 dark:text-white"><PlayerLink managerId={r.manager_id} name={r.name} /></div>
              <div className="text-xs text-slate-500">{new Date(r.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}</div>
            </div>
            <div className="flex shrink-0 gap-2">
              <button disabled={busyId === r.id} onClick={() => decide(r.id, 'reject')} className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:text-slate-200 dark:hover:bg-white/10">拒絕</button>
              <button disabled={busyId === r.id} onClick={() => decide(r.id, 'approve')} className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">核准</button>
            </div>
          </li>
        ))}
      </ul>
      <ModalShell
        isOpen={Boolean(done)} onClose={() => setDone(null)} title={done?.title || ''} maxWidth="max-w-sm"
        footer={<div className="flex justify-end"><button type="button" data-testid="join-review-done-ok" onClick={() => setDone(null)} className={MODAL_PRIMARY_BTN}>知道了</button></div>}
      >
        <p data-testid="join-review-done" className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">{done?.text}</p>
      </ModalShell>
    </section>
  )
}
