'use client'
// 升降登錄「自動登錄」面板：開關、狀態、手動預覽／抓取、最近結果。排程在資料庫 pg_cron（cpbl_trans_tick，開賽前窗口內才呼叫）→ /api/cron/cpbl-ingest?mode=trans。
import { useCallback, useEffect, useState } from 'react'
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—')
const STATUS_TEXT = { new: '會新登錄', inserted: '已登錄', existing: '已有', unmatched: '找不到球員', unknown: '不處理', error: '失敗' }
const STATUS_CLS = { new: 'text-cyan-700 dark:text-cyan-300', inserted: 'text-emerald-700 dark:text-emerald-300', existing: 'text-slate-400', unmatched: 'text-amber-600', unknown: 'text-slate-400', error: 'text-red-600' }
const RUN_CLS = { ok: 'text-emerald-600', error: 'text-red-600', paused: 'text-amber-600', capped: 'text-amber-600', low_credits: 'text-amber-600' }

export default function TransAutoPanel() {
  const [st, setSt] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState(null) // { title, text, okLabel, run }
  const [result, setResult] = useState(null)

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/cpbl-transactions/auto', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || '讀取失敗')
      setSt(j); setError('')
    } catch (e) { setError(e.message || '讀取失敗') }
  }, [])
  useEffect(() => { load() }, [load])

  const post = async (body, key) => {
    setBusy(key); setError('')
    try {
      const r = await fetch('/api/admin/cpbl-transactions/auto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json()
      if (body.action === 'run') setResult(j)
      else if (!r.ok || !j.success) throw new Error(j.error || '處理失敗')
      if (body.action === 'run' && !j.success && j.status !== 'low_credits') setError(j.message || j.error || '抓取失敗')
    } catch (e) { setError(e.message || '處理失敗') } finally { setBusy(''); load() }
  }

  const toggle = () => {
    if (st.enabled) return post({ enabled: false }, 'toggle')
    setConfirm({ title: '開啟自動登錄？', text: `開啟後，每場比賽開賽前 ${st.preMinutes} 分鐘起，每 ${st.intervalMin} 分鐘從官網抓一次升降登錄並自動寫入（多場比賽窗口重疊時共用一次）。每次抓取扣 Scrape.do 額度 10 credits。`, okLabel: '開啟', run: () => post({ enabled: true }, 'toggle') })
  }
  const run = (apply) => {
    if (!apply) return post({ action: 'run', apply: false }, 'preview')
    setConfirm({ title: '抓一次並登錄？', text: '會立刻從官網抓取當月的升降登錄，把資料庫還沒有的異動登錄進去（已有的不會重複、不會刪除舊資料），並更新球員的真實狀態。', okLabel: '抓取並登錄', run: () => post({ action: 'run', apply: true }, 'apply') })
  }

  if (!st) return error ? <p data-testid="trans-auto-error" className="mb-6 text-sm text-red-600">{error}</p> : null
  const lowCredits = st.remaining !== null && st.remaining < 5000

  return (
    <section data-testid="trans-auto" className="mb-8 rounded-2xl border border-cyan-200 bg-white/90 p-6 shadow-xl dark:border-cyan-500/30 dark:bg-slate-900/70">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-black text-slate-900 dark:text-white">自動登錄</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">每場比賽開賽前 {st.preMinutes} 分鐘起，每 {st.intervalMin} 分鐘從官網抓一次，開賽後不再抓；多場窗口重疊時共用一次。只新增資料庫還沒有的異動，不會刪除舊資料。</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className={`text-sm font-bold ${st.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>{busy === 'toggle' ? '更新中…' : st.enabled ? '自動登錄中' : '已關閉'}</span>
          <button type="button" role="switch" aria-checked={st.enabled} aria-label="自動登錄" data-testid="trans-auto-switch" onClick={toggle} disabled={busy === 'toggle'} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${st.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
            <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${st.enabled ? 'translate-x-5' : ''}`} />
          </button>
        </div>
      </div>

      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="inline text-slate-500">上次抓取：</dt><dd className="inline font-semibold text-slate-900 dark:text-white">{fmt(st.lastFetchAt)}</dd></div>
        <div><dt className="inline text-slate-500">現在：</dt><dd className="inline font-semibold text-slate-900 dark:text-white">{st.plan?.due ? '在窗口內，下一輪會抓' : st.plan?.reason}{!st.plan?.inWindow && st.plan?.nextWindowAt ? `（下個窗口 ${fmt(st.plan.nextWindowAt)}）` : ''}</dd></div>
        <div><dt className="inline text-slate-500">Scrape.do 剩餘額度：</dt><dd className={`inline font-semibold ${lowCredits ? 'text-red-600' : 'text-slate-900 dark:text-white'}`}>{st.remaining === null ? '—' : st.remaining.toLocaleString()}</dd></div>
      </dl>
      {lowCredits && <p data-testid="trans-auto-lowcredits" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">額度低於安全下限（5,000），自動抓取（和即時同步一樣）會暫停；請先補充 Scrape.do 額度。手動預覽仍可用，但每次要扣 10～20 credits。</p>}
      {!st.usingScrapeDo && <p className="mt-2 text-sm text-red-600">還沒設定 Scrape.do（CPBL_FETCH_VIA 與 SCRAPE_DO_TOKEN），無法抓取。</p>}
      {error && <p data-testid="trans-auto-error" className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" data-testid="trans-preview" disabled={Boolean(busy)} onClick={() => run(false)} className={MODAL_GHOST_BTN}>{busy === 'preview' ? '抓取中…' : '預覽（抓一次，不登錄）'}</button>
        <button type="button" data-testid="trans-apply" disabled={Boolean(busy)} onClick={() => run(true)} className={MODAL_PRIMARY_BTN}>{busy === 'apply' ? '登錄中…' : '抓一次並登錄'}</button>
      </div>

      {result && (
        <div data-testid="trans-result" className="mt-4 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
          <div className="font-bold text-slate-900 dark:text-white">{result.status === 'dry' ? '預覽：' : ''}{result.message}{result.credits ? `（扣 ${result.credits} credits）` : ''}</div>
          {result.rows?.length > 0 && (
            <ul className="mt-2 max-h-64 space-y-0.5 overflow-auto font-mono text-xs">
              {result.rows.filter((r) => r.status !== 'existing').slice(0, 200).map((r, i) => (
                <li key={i} className={STATUS_CLS[r.status]}>{r.date}　{r.player}　{r.team}　{r.reason}　→ {STATUS_TEXT[r.status]}{r.note ? `（${r.note}）` : ''}</li>
              ))}
              {result.rows.every((r) => r.status === 'existing') && <li className="text-slate-500">官網的異動資料庫都已經有了，沒有要新增的。</li>}
            </ul>
          )}
        </div>
      )}

      {st.runs?.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-bold text-slate-600 dark:text-slate-300">最近的自動／手動執行（{st.runs.length}）</summary>
          <ul className="mt-2 space-y-0.5 text-xs">
            {st.runs.map((r, i) => (
              <li key={i}><span className="text-slate-400">{fmt(r.ran_at)}</span>　<span className={RUN_CLS[r.status] || 'text-slate-500'}>{r.status}</span>　{r.message?.replace('升降登錄：', '')}{r.credits ? `　（${r.credits} credits）` : ''}{r.trigger === 'manual' ? '　手動' : ''}</li>
            ))}
          </ul>
        </details>
      )}

      <ModalShell
        isOpen={Boolean(confirm)} onClose={() => setConfirm(null)} title={confirm?.title || ''} maxWidth="max-w-md"
        footer={confirm && (
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(null)} className={MODAL_GHOST_BTN}>取消</button>
            <button type="button" data-testid="trans-confirm-ok" onClick={() => { const f = confirm.run; setConfirm(null); f() }} className={MODAL_PRIMARY_BTN}>{confirm.okLabel}</button>
          </div>
        )}
      >
        <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">{confirm?.text}</p>
      </ModalShell>
    </section>
  )
}
