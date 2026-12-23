'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'
import { FormHero, Notice, GHOST_BTN, PRIMARY_BTN, INPUT } from '@/components/leagueForm/ui'
import { FEEDBACK_DAILY_LIMIT, MAX_SUBJECT, MAX_BODY } from '@/lib/shared/feedback'

const fmt = (iso) => new Date(iso).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export default function FeedbackPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [tickets, setTickets] = useState([])
  const [remaining, setRemaining] = useState(FEEDBACK_DAILY_LIMIT)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/feedback', { cache: 'no-store' })
      if (res.status === 401) { router.push('/login'); return }
      const data = await res.json()
      if (!data.success) { setError(data.error || '載入失敗'); return }
      setTickets(data.tickets); setRemaining(data.remaining_today)
    } catch { setError('載入失敗，請稍後再試') } finally { setLoading(false) }
  }, [router])
  useEffect(() => { load() }, [load])

  const submit = async (e) => {
    e.preventDefault()
    if (sending) return
    setError(''); setDone('')
    if (!subject.trim() || !body.trim()) { setError('請填寫主旨與內容'); return }
    setSending(true)
    try {
      const res = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject, body }) })
      const data = await res.json().catch(() => ({}))
      if (!data.success) { setError(data.error || '送出失敗'); if (res.status === 429) setRemaining(0); return }
      setSubject(''); setBody(''); setDone('已送出，管理員回覆後會通知你。')
      await load()
    } catch { setError('送出失敗，請稍後再試') } finally { setSending(false) }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:py-8">
      <FormHero eyebrow="意見反映" title="意見反映" subtitle="遇到問題或有建議都可以告訴管理員，回覆後會通知你。">
        <button onClick={() => router.push('/home')} className={`${GHOST_BTN} !border-white/20 !bg-white/10 !text-white !py-2 hover:!bg-white/20`}>← 回首頁</button>
      </FormHero>

      <form onSubmit={submit} className="mt-6 space-y-3 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-5 shadow-sm" data-testid="feedback-form">
        {error && <Notice tone="error">{error}</Notice>}
        {done && <Notice tone="success">{done}</Notice>}
        <div>
          <label className="mb-1 block text-sm font-bold text-slate-700 dark:text-slate-200" htmlFor="fb-subject">主旨</label>
          <input id="fb-subject" className={INPUT} value={subject} maxLength={MAX_SUBJECT} onChange={(e) => setSubject(e.target.value)} placeholder="一句話說明想反映什麼" />
          <div className="mt-1 text-right text-xs text-slate-500">{subject.length}/{MAX_SUBJECT}</div>
        </div>
        <div>
          <label className="mb-1 block text-sm font-bold text-slate-700 dark:text-slate-200" htmlFor="fb-body">內容</label>
          <textarea id="fb-body" rows={6} className={INPUT} value={body} maxLength={MAX_BODY} onChange={(e) => setBody(e.target.value)} placeholder="詳細描述（發生在哪個聯盟／頁面、怎麼操作的）" />
          <div className="mt-1 text-right text-xs text-slate-500">{body.length}/{MAX_BODY}</div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400" data-testid="feedback-remaining">每人每天最多 {FEEDBACK_DAILY_LIMIT} 則，今天還能送 {remaining} 則</span>
          <button type="submit" disabled={sending || remaining <= 0} data-testid="feedback-submit" className={`${PRIMARY_BTN} !py-2 disabled:opacity-50`}>{sending ? '送出中…' : remaining <= 0 ? '今天已達上限' : '送出'}</button>
        </div>
      </form>

      <h2 className="mt-8 mb-3 text-lg font-black text-slate-900 dark:text-white">我的反映</h2>
      {loading ? <PageLoader text="載入中…" /> : tickets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 py-10 text-center text-slate-500">還沒有送出過反映</div>
      ) : (
        <div className="space-y-3" data-testid="feedback-list">
          {tickets.map((t) => (
            <article key={t.id} className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-4 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-black text-slate-900 dark:text-white">{t.subject}</h3>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${t.reply ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'}`}>{t.reply ? '已回覆' : '等待回覆'}</span>
                <time className="ml-auto text-xs text-slate-500">{fmt(t.created_at)}</time>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{t.body}</p>
              {t.reply && (
                <div className="mt-3 rounded-xl border border-emerald-200 dark:border-emerald-500/20 bg-emerald-50 dark:bg-emerald-500/10 p-3">
                  <div className="mb-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">管理員回覆 · {fmt(t.replied_at)}</div>
                  <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">{t.reply}</p>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
