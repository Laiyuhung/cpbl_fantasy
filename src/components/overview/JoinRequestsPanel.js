'use client'

import { useCallback, useEffect, useState } from 'react'

// 公開加入審核面板（聯盟管理員／共同管理員看得到；沒有待審申請時整塊不顯示）
export default function JoinRequestsPanel({ leagueId }) {
  const [requests, setRequests] = useState([])
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/league/${leagueId}/join-requests`)
      const data = await res.json()
      if (res.ok && data.success) setRequests(data.requests || [])
    } catch { /* 忽略：下次重新載入再試 */ }
  }, [leagueId])

  useEffect(() => { load() }, [load])

  const decide = async (id, action) => {
    setBusyId(id); setError('')
    try {
      const res = await fetch(`/api/league/${leagueId}/join-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: id, action }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) setError(data.error || '處理失敗')
      else if (action === 'approve') window.dispatchEvent(new Event('leagues-changed'))
    } catch {
      setError('處理失敗，請稍後再試')
    } finally {
      setBusyId(null)
      load()
    }
  }

  if (requests.length === 0 && !error) return null

  return (
    <section className="rounded-2xl border border-amber-300/60 bg-amber-50 p-4 sm:p-5 dark:border-amber-400/30 dark:bg-amber-500/10">
      <h3 className="mb-3 text-sm font-bold text-amber-900 dark:text-amber-200">加入申請（{requests.length}）</h3>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      <ul className="space-y-2">
        {requests.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/80 px-3 py-2 dark:bg-white/5">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">{r.name}</div>
              <div className="text-xs text-slate-500">{new Date(r.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}</div>
            </div>
            <div className="flex shrink-0 gap-2">
              <button disabled={busyId === r.id} onClick={() => decide(r.id, 'reject')} className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:text-slate-200 dark:hover:bg-white/10">拒絕</button>
              <button disabled={busyId === r.id} onClick={() => decide(r.id, 'approve')} className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">核准</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
