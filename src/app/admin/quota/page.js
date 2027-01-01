'use client'
// 後台「額度管理」：查看與手動補發、扣回每位玩家的「建立聯盟額度」。額度記在帳本 league_quota_ledger（reason = 'admin_adjust'）。
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import PageLoader from '@/components/PageLoader'
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'
import { FormHero, Chip, INPUT } from '@/components/leagueForm/ui'
import { errMsg } from '@/lib/client/clientError'

const fmtTime = (iso) => new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const GRID = 'grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1.6fr)_72px_64px_64px_72px_212px] sm:items-center'

function Balance({ n }) {
  const tone = n > 0 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : n < 0 ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300' : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'
  return <span data-testid="quota-balance" className={`inline-flex min-w-[2.5rem] justify-center rounded-full px-2.5 py-0.5 text-sm font-black tabular-nums ${tone}`}>{n}</span>
}

export default function AdminQuotaPage() {
  const [q, setQ] = useState('')
  const [state, setState] = useState({ loading: true, error: '', status: 0, rows: [], maxAdjust: 50 })
  const [notice, setNotice] = useState('')
  const [adjust, setAdjust] = useState(null) // { row, delta, note, error, saving }
  const [history, setHistory] = useState(null) // { row, loading, items, error }
  const seq = useRef(0)

  const load = useCallback(async (query) => {
    const mine = ++seq.current
    try {
      const res = await fetch(`/api/admin/quota${query ? `?q=${encodeURIComponent(query)}` : ''}`)
      const j = await res.json().catch(() => null)
      if (mine !== seq.current) return
      if (!res.ok || !j?.success) return setState((s) => ({ ...s, loading: false, status: res.status, error: j?.error || '讀取失敗' }))
      setState({ loading: false, error: '', status: 200, rows: j.managers, maxAdjust: j.max_adjust || 50 })
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ ...s, loading: false, error: errMsg(e, '讀取失敗') }))
    }
  }, [])

  useEffect(() => { const t = setTimeout(() => load(q.trim()), q ? 300 : 0); return () => clearTimeout(t) }, [q, load])

  const openAdjust = (row, delta = 1) => setAdjust({ row, delta: String(delta), note: '', error: '', saving: false })
  const num = adjust ? Number(adjust.delta) : 0
  const valid = adjust && adjust.delta.trim() !== '' && Number.isInteger(num) && num !== 0
  const after = adjust && valid ? adjust.row.balance + num : null

  const submit = async () => {
    if (!adjust) return
    let error = ''
    if (!valid) error = '請輸入不是 0 的整數（正數＝補發，負數＝扣回）'
    else if (Math.abs(num) > state.maxAdjust) error = `一次最多調整 ${state.maxAdjust} 點`
    else if (after < 0) error = `這位玩家目前只有 ${adjust.row.balance} 點額度，不能再扣 ${-num} 點`
    else if (adjust.note.length > 100) error = '備註最多 100 字'
    if (error) return setAdjust((a) => ({ ...a, error }))
    setAdjust((a) => ({ ...a, saving: true, error: '' }))
    try {
      const res = await fetch('/api/admin/quota', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ manager_id: adjust.row.manager_id, delta: num, note: adjust.note }) })
      const j = await res.json().catch(() => null)
      if (!res.ok || !j?.success) return setAdjust((a) => ({ ...a, saving: false, error: j?.error || '調整失敗' }))
      setNotice(`已${num > 0 ? '補發' : '扣回'} ${Math.abs(num)} 點給「${adjust.row.name}」，目前餘額 ${j.balance} 點`)
      setAdjust(null)
      load(q.trim())
    } catch (e) {
      setAdjust((a) => ({ ...a, saving: false, error: errMsg(e, '調整失敗') }))
    }
  }

  const openHistory = async (row) => {
    setHistory({ row, loading: true, items: [], error: '' })
    try {
      const res = await fetch(`/api/admin/quota/history?manager_id=${row.manager_id}`)
      const j = await res.json().catch(() => null)
      setHistory({ row, loading: false, items: j?.history || [], error: res.ok && j?.success ? '' : j?.error || '讀取失敗' })
    } catch (e) {
      setHistory({ row, loading: false, items: [], error: errMsg(e, '讀取失敗') })
    }
  }

  if (state.loading) return <PageLoader text="載入額度資料中…" />
  if (state.status === 401 || state.status === 403) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center" data-testid="quota-forbidden">
        <h1 className="text-xl font-black text-slate-900 dark:text-white">只有網站管理員可以使用</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{state.error}</p>
        <Link href="/home" className="mt-5 inline-block rounded-xl bg-cyan-500 px-5 py-2 text-sm font-bold text-slate-950">回首頁</Link>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:py-8">
      <Link href="/admin" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300">‹ 後台</Link>
      <FormHero eyebrow="ADMIN" title="額度管理" subtitle="查看與手動補發、扣回每位玩家的「建立聯盟額度」。每次調整都會留下一筆紀錄（誰、什麼時候、為什麼）。">
        <Chip tone="cyan">建立一個聯盟用 1 點</Chip>
        <Chip>一次最多調整 {state.maxAdjust} 點</Chip>
      </FormHero>

      <div className="space-y-2">
        <input data-testid="quota-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋玩家名稱或 Email（全站玩家有上千位）…" className={`${INPUT} !w-full sm:!w-96`} />
        <p className="text-xs text-slate-500 dark:text-slate-400" data-testid="quota-hint">
          {q.trim() ? `搜尋「${q.trim()}」：找到 ${state.rows.length} 位${state.rows.length >= 50 ? '（最多顯示 50 位，請輸入更完整的關鍵字）' : ''}` : `沒有搜尋時，只列出有額度紀錄的玩家（${state.rows.length} 位）；要補發給沒有紀錄的玩家，請先搜尋他的名稱或 Email。`}
        </p>
      </div>

      <p data-testid="quota-legend" className="rounded-xl bg-slate-50 px-4 py-2.5 text-xs leading-relaxed text-slate-600 dark:bg-white/5 dark:text-slate-300">
        <b>餘額</b>＝現在還能用的點數；<b>購買</b>＝玩家付費買的；<b>已用</b>＝已拿去建立聯盟的（建立失敗退回的會扣掉）；<b>管理員調整</b>＝手動補發（＋）或扣回（－）的總和。　餘額 ＝ 購買 － 已用 ＋ 管理員調整
      </p>

      {notice && (
        <div data-testid="quota-notice" role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-300/60 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-200">
          <span>✅ {notice}</span>
          <button onClick={() => setNotice('')} className="shrink-0 text-xs font-bold opacity-70 hover:opacity-100">關閉</button>
        </div>
      )}
      {state.error && <div className="rounded-xl border border-red-300/60 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-300">❌ {state.error}</div>}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70">
        <div className={`${GRID} hidden border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-black tracking-wider text-slate-500 dark:border-white/10 dark:bg-slate-800 dark:text-slate-400 sm:grid`}>
          <span>玩家</span><span className="text-center" title="現在還能用幾點建立聯盟">餘額</span><span className="text-center" title="玩家付費買的點數">購買</span><span className="text-center" title="已拿去建立聯盟的點數（建立失敗退回的會扣掉）">已用</span><span className="text-center" title="管理員手動補發（＋）或扣回（－）的總和">管理員調整</span><span className="text-right">操作</span>
        </div>
        {state.rows.length === 0 ? (
          <p data-testid="quota-empty" className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">{q.trim() ? '找不到符合的玩家' : '還沒有任何額度紀錄'}</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {state.rows.map((r) => (
              <div key={r.manager_id} data-testid="quota-row" data-manager-id={r.manager_id} data-balance={r.balance} className={`${GRID} px-4 py-3`}>
                <div className="min-w-0">
                  <div className="truncate font-bold text-slate-900 dark:text-white">{r.name}</div>
                  <div className="truncate text-xs text-slate-500 dark:text-slate-400">{r.email || '（沒有 Email）'}</div>
                </div>
                <div className="flex items-center justify-between sm:block sm:text-center"><span className="text-xs text-slate-500 sm:hidden">餘額</span><Balance n={r.balance} /></div>
                <div className="flex items-center justify-between text-sm tabular-nums text-slate-700 dark:text-slate-200 sm:block sm:text-center"><span className="text-xs text-slate-500 sm:hidden">購買</span>{r.purchased}</div>
                <div className="flex items-center justify-between text-sm tabular-nums text-slate-700 dark:text-slate-200 sm:block sm:text-center"><span className="text-xs text-slate-500 sm:hidden">已用</span>{r.used}</div>
                <div className="flex items-center justify-between text-sm tabular-nums text-slate-700 dark:text-slate-200 sm:block sm:text-center"><span className="text-xs text-slate-500 sm:hidden">管理員調整</span>{r.adjusted > 0 ? `+${r.adjusted}` : r.adjusted}</div>
                <div className="flex items-center justify-end gap-1.5">
                  <button data-testid="quota-plus" onClick={() => openAdjust(r, 1)} className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-black text-white hover:bg-emerald-400">＋1</button>
                  <button data-testid="quota-minus" onClick={() => openAdjust(r, -1)} disabled={r.balance <= 0} className="rounded-lg bg-red-500 px-2.5 py-1 text-xs font-black text-white hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-40">－1</button>
                  <button data-testid="quota-adjust-btn" onClick={() => openAdjust(r, 1)} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10">調整…</button>
                  <button data-testid="quota-history-btn" onClick={() => openHistory(r)} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10">明細</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 補發／扣回：用站內視窗確認，不用瀏覽器內建的對話框 */}
      <ModalShell
        isOpen={!!adjust}
        onClose={() => !adjust?.saving && setAdjust(null)}
        title="調整建立聯盟額度"
        subtitle={adjust ? `${adjust.row.name}　${adjust.row.email || ''}` : ''}
        maxWidth="max-w-md"
        footer={adjust && (
          <div className="flex items-center justify-end gap-2">
            <button data-testid="quota-cancel" onClick={() => setAdjust(null)} disabled={adjust.saving} className={MODAL_GHOST_BTN}>取消</button>
            <button data-testid="quota-submit" onClick={submit} disabled={adjust.saving || !valid} className={`${MODAL_PRIMARY_BTN} disabled:cursor-not-allowed disabled:opacity-50`}>
              {adjust.saving ? '處理中…' : num < 0 ? `確認扣回 ${-num} 點` : `確認補發 ${valid ? num : ''} 點`}
            </button>
          </div>
        )}
      >
        {adjust && (
          <div data-testid="quota-dialog" className="space-y-4">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 dark:bg-white/5">
              <span className="text-sm text-slate-600 dark:text-slate-300">目前餘額</span><Balance n={adjust.row.balance} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400">調整點數（正數＝補發，負數＝扣回）</label>
              <div className="flex items-center gap-2">
                {[-5, -1].map((d) => <button key={d} type="button" onClick={() => setAdjust((a) => ({ ...a, delta: String((Number(a.delta) || 0) + d), error: '' }))} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10">{d}</button>)}
                <input data-testid="quota-delta" type="number" step="1" value={adjust.delta} onChange={(e) => setAdjust((a) => ({ ...a, delta: e.target.value, error: '' }))} className={`${INPUT} !w-24 text-center`} />
                {[1, 5].map((d) => <button key={d} type="button" onClick={() => setAdjust((a) => ({ ...a, delta: String((Number(a.delta) || 0) + d), error: '' }))} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10">+{d}</button>)}
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400">備註（選填，最多 100 字；會記在明細裡）</label>
              <input data-testid="quota-note" type="text" maxLength={100} value={adjust.note} onChange={(e) => setAdjust((a) => ({ ...a, note: e.target.value }))} placeholder="例如：補償建立失敗、活動贈送" className={`${INPUT} !w-full`} />
            </div>
            <div data-testid="quota-preview" className={`rounded-xl border px-4 py-3 text-sm font-semibold ${after !== null && after < 0 ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-300' : 'border-cyan-300/60 bg-cyan-50 text-cyan-800 dark:border-cyan-400/30 dark:bg-cyan-500/10 dark:text-cyan-200'}`}>
              {after === null ? '請輸入要調整的點數' : `調整後餘額：${adjust.row.balance} ${num > 0 ? '＋' : '－'} ${Math.abs(num)} ＝ ${after} 點`}
            </div>
            {adjust.error && <p data-testid="quota-error" className="text-sm font-semibold text-red-600 dark:text-red-400">❌ {adjust.error}</p>}
          </div>
        )}
      </ModalShell>

      <ModalShell isOpen={!!history} onClose={() => setHistory(null)} title="額度明細" subtitle={history ? `${history.row.name}　${history.row.email || ''}` : ''} maxWidth="max-w-xl">
        {history && (history.loading ? <p className="py-6 text-center text-sm text-slate-500">載入中…</p> : history.error ? <p className="text-sm font-semibold text-red-600">❌ {history.error}</p> : history.items.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">還沒有任何紀錄</p> : (
          <div data-testid="quota-history" className="divide-y divide-slate-100 dark:divide-white/5">
            {history.items.map((h) => (
              <div key={h.id} data-testid="quota-history-row" className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-white">{h.reason_label}</div>
                  {h.note && <div className="break-words text-xs text-slate-500 dark:text-slate-400">{h.note}</div>}
                  <div className="text-[11px] text-slate-400">{fmtTime(h.created_at)}{h.created_by_name ? `・操作者：${h.created_by_name}` : ''}</div>
                </div>
                <span className={`shrink-0 font-black tabular-nums ${h.delta > 0 ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300'}`}>{h.delta > 0 ? `+${h.delta}` : h.delta}</span>
              </div>
            ))}
          </div>
        ))}
      </ModalShell>
    </div>
  )
}
