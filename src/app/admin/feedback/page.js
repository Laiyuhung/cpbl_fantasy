'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'
import { FormHero, Notice, GHOST_BTN, PRIMARY_BTN, INPUT } from '@/components/leagueForm/ui'
import { getUsernameInfo } from '@/lib/client/usernameClient'
import { MAX_REPLY } from '@/lib/shared/feedback'

const fmt = (iso) => new Date(iso).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const FILTERS = [['all', '全部'], ['open', '待回覆'], ['answered', '已回覆']]

export default function AdminFeedbackPage() {
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [filter, setFilter] = useState('open')
  const [tickets, setTickets] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState({})
  const [savingId, setSavingId] = useState(null)
  const [okId, setOkId] = useState(null)

  useEffect(() => {
    (async () => {
      try {
        const info = await getUsernameInfo()
        if (!info) { router.push('/login'); return }
        if (!(info.is_admin ?? info.isAdmin)) { router.push('/home'); return }
        setReady(true)
      } catch { setError('無法驗證管理員權限') }
    })()
  }, [router])

  const load = useCallback(async (status) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/feedback?status=${status}`, { cache: 'no-store' })
      const data = await res.json()
      if (!data.success) { setError(data.error || '載入失敗'); return }
      setError(''); setTickets(data.tickets)
    } catch { setError('載入失敗，請稍後再試') } finally { setLoading(false) }
  }, [])
  useEffect(() => { if (ready) load(filter) }, [ready, filter, load])

  const send = async (t) => {
    const text = (drafts[t.id] ?? '').trim()
    if (!text || savingId) return
    setSavingId(t.id); setError(''); setOkId(null)
    try {
      const res = await fetch('/api/admin/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id, reply: text }) })
      const data = await res.json().catch(() => ({}))
      if (!data.success) { setError(data.error || '回覆失敗'); return }
      setDrafts((d) => ({ ...d, [t.id]: undefined })); setOkId(t.id)
      await load(filter)
    } catch { setError('回覆失敗，請稍後再試') } finally { setSavingId(null) }
  }

  if (!ready) return error ? <div className="p-6"><Notice tone="error">{error}</Notice></div> : <PageLoader text="驗證中…" />

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
      <FormHero eyebrow="後台" title="意見反映" subtitle="回覆玩家的意見；送出後會通知該玩家。">
        <button onClick={() => router.push('/admin')} className={`${GHOST_BTN} !border-white/20 !bg-white/10 !text-white !py-2 hover:!bg-white/20`}>← 後台</button>
      </FormHero>
      <div className="mt-6 flex gap-2">
        {FILTERS.map(([k, label]) => (
          <button key={k} onClick={() => setFilter(k)} data-testid={`fb-filter-${k}`} className={`rounded-full px-4 py-1.5 text-sm font-bold ${filter === k ? 'bg-cyan-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300'}`}>{label}</button>
        ))}
      </div>
      {error && <Notice tone="error" className="mt-4">{error}</Notice>}
      <div className="mt-4 space-y-4" data-testid="admin-feedback-list">
        {loading ? <PageLoader text="載入中…" /> : tickets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 py-12 text-center text-slate-500">沒有資料</div>
        ) : tickets.map((t) => (
          <article key={t.id} className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-black text-slate-900 dark:text-white">{t.subject}</h3>
              <span className="text-xs text-slate-500">來自 {t.manager_name}</span>
              <time className="ml-auto text-xs text-slate-500">{fmt(t.created_at)}</time>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{t.body}</p>
            {t.reply && <div className="mt-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 p-3 text-sm"><div className="mb-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">已回覆 · {fmt(t.replied_at)}</div><p className="whitespace-pre-wrap text-slate-800 dark:text-slate-200">{t.reply}</p></div>}
            <textarea rows={3} className={`${INPUT} mt-3`} maxLength={MAX_REPLY} placeholder={t.reply ? '修改回覆（送出後會再通知玩家一次）' : '輸入回覆內容'} value={drafts[t.id] ?? ''} onChange={(e) => setDrafts((d) => ({ ...d, [t.id]: e.target.value }))} data-testid={`fb-reply-${t.id}`} />
            <div className="mt-2 flex items-center justify-end gap-3">
              {okId === t.id && <span className="text-xs font-bold text-emerald-600">已送出並通知玩家</span>}
              <button onClick={() => send(t)} disabled={savingId === t.id || !(drafts[t.id] ?? '').trim()} className={`${PRIMARY_BTN} !py-2 disabled:opacity-50`}>{savingId === t.id ? '送出中…' : t.reply ? '更新回覆' : '回覆'}</button>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
