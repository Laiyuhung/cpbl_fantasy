'use client'

// 官網比賽數據（後台）：cpbl_schedule_2026 ＋ cpbl_schedule 的全部比賽，一軍／二軍／熱身賽（春訓）。
//   · 「查看數據」直接在這裡看官網的逐局比分與打擊／投球成績（走 /api/cpbl/live）
//   · 官網還沒建立的賽季（例如 2027）、延賽、還沒開打的比賽不會給官網連結，改成顯示原因，不讓人點進去只看到「不存在」
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import PageLoader from '@/components/PageLoader'
import ModalShell, { MODAL_GHOST_BTN } from '@/components/ModalShell'
import { FormHero } from '@/components/leagueForm/ui'
import { getUsernameInfo } from '@/lib/usernameClient'

const TEAMS = ['統一獅', '中信兄弟', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹']
const KINDS = [{ key: '', label: '全部' }, { key: 'A', label: '一軍' }, { key: 'D', label: '二軍' }, { key: 'G', label: '春訓' }]
const KIND_STYLE = {
  A: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  D: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  G: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
}
const STATUS_STYLE = {
  available: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  upcoming: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  postponed: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  not_created: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
  not_stored: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
}
const INPUT = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-cyan-500/60 dark:border-slate-700 dark:bg-slate-800 dark:text-white'
const PAGE_SIZE = 40
const WEEK = ['日', '一', '二', '三', '四', '五', '六']

const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' }) : '')
const dateLabel = (d) => `${d.slice(5).replace('-', '/')}（${WEEK[new Date(`${d}T00:00:00+08:00`).getDay()]}）`

export default function CpblBoxPage() {
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [season, setSeason] = useState('2026')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [team, setTeam] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [picked, setPicked] = useState(null)

  useEffect(() => {
    getUsernameInfo().then((d) => {
      if (!(d?.is_admin ?? d?.isAdmin)) { alert('你沒有管理員權限'); router.push('/home'); return }
      setReady(true)
    }).catch(() => router.push('/login'))
  }, [router])

  // 清單：篩選條件改變時重新載入（回到第 1 頁）；寫入資料庫有新進度時自動重新載入（維持目前頁碼）
  const paramsRef = useRef({})
  paramsRef.current = { season, kind, status, team, from, to }
  const reqId = useRef(0)
  const loadList = useCallback((resetPage) => {
    const id = ++reqId.current
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(paramsRef.current)) if (v) q.set(k, v)
    return fetch(`/api/admin/cpbl-box-games?${q}`).then((r) => r.json()).then((j) => {
      if (id !== reqId.current) return // 已經有更新的請求
      if (!j.success) setError(j.error || '讀取失敗')
      else { setError(''); setData(j); if (resetPage) setPage(1) }
    }).catch(() => id === reqId.current && setError('讀取失敗'))
  }, [])
  useEffect(() => { if (ready) loadList(true) }, [ready, season, kind, status, team, from, to, loadList])

  // 寫入資料庫的狀況：每 30 秒更新；進度有變（有新資料寫入／失敗）就順便重新載入清單
  const [ingest, setIngest] = useState(null)
  const [ingestBusy, setIngestBusy] = useState(false)
  const [ingestAt, setIngestAt] = useState(null)
  const sigRef = useRef(null)
  const loadIngest = useCallback(async () => {
    setIngestBusy(true)
    try {
      const j = await fetch('/api/admin/cpbl-box-games/ingest').then((r) => r.json())
      if (j.success) {
        setIngest(j); setIngestAt(new Date())
        const sig = `${j.lastWriteAt}|${j.finished}|${j.inProgress}|${j.errorCount}|${j.blocked?.until || ''}`
        if (sigRef.current !== null && sigRef.current !== sig) loadList(false)
        sigRef.current = sig
      }
    } catch { /* 下一輪再試 */ } finally { setIngestBusy(false) }
  }, [loadList])
  // 手動抓取（一次一場）：下一場／指定場次／清單每列的按鈕共用。官網暫停期間會先問要不要硬試。
  const [manual, setManual] = useState({ busy: false, result: null })
  const runManual = useCallback(async (body) => {
    setManual({ busy: true, result: null })
    let j
    try {
      const res = await fetch('/api/admin/cpbl-box-games/ingest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      j = await res.json()
    } catch { j = { success: false, outcome: 'error', message: '連線失敗，請稍後再試' } }
    if (j.outcome === 'paused' && !body.force) {
      if (window.confirm(`${j.message}\n\n仍要強制嘗試嗎？`)) return runManual({ ...body, force: true })
    }
    setManual({ busy: false, result: j })
    loadIngest(); loadList(false)
  }, [loadIngest, loadList])

  useEffect(() => {
    if (!ready) return
    loadIngest()
    const timer = setInterval(loadIngest, 30000)
    return () => clearInterval(timer)
  }, [ready, loadIngest])

  const games = data?.games || []
  const pages = Math.max(1, Math.ceil(games.length / PAGE_SIZE))
  const shown = useMemo(() => games.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [games, page])
  const sc = data?.counts?.bySeason || {}

  if (!ready) return <PageLoader />

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:py-8">
      <FormHero eyebrow="CPBL" title="官網比賽數據" subtitle="cpbl_schedule_2026 與 cpbl_schedule 的全部比賽。點「查看數據」看官網的逐局比分與打擊／投球成績。" />

      <IngestPanel s={ingest} busy={ingestBusy} at={ingestAt} onRefresh={loadIngest} manual={manual} onManual={runManual} seasons={data?.seasons || [2026]} />

      <div data-testid="season-counts" className="grid gap-3 sm:grid-cols-2">
        {(data?.seasons || []).map((y) => (
          <div key={y} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
            <div className="flex items-baseline justify-between"><span className="text-lg font-black text-slate-900 dark:text-white">{y} 賽季</span><span className="text-sm text-slate-500 dark:text-slate-400">共 {sc[y]?.total} 場</span></div>
            <div className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
              <span className={`rounded-full px-2.5 py-1 ${KIND_STYLE.A}`}>一軍 {sc[y]?.A}</span>
              <span className={`rounded-full px-2.5 py-1 ${KIND_STYLE.D}`}>二軍 {sc[y]?.D}</span>
              <span className={`rounded-full px-2.5 py-1 ${KIND_STYLE.G}`}>春訓 {sc[y]?.G}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">賽季
          <select data-testid="f-season" className={`${INPUT} mt-1 block`} value={season} onChange={(e) => setSeason(e.target.value)}>
            <option value="">全部</option>{(data?.seasons || ['2026']).map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <div className="text-xs font-bold text-slate-500 dark:text-slate-400">賽事
          <div className="mt-1 flex overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
            {KINDS.map((k) => <button key={k.key} data-testid={`f-kind-${k.key || 'all'}`} onClick={() => setKind(k.key)} className={`px-3 py-2 text-sm font-semibold ${kind === k.key ? 'bg-cyan-500 text-slate-950' : 'bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{k.label}</button>)}
          </div>
        </div>
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">狀態
          <select data-testid="f-status" className={`${INPUT} mt-1 block`} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部</option><option value="available">可查看</option><option value="not_stored">尚未抓取</option><option value="upcoming">尚未開打</option><option value="postponed">延賽</option><option value="not_created">官網尚未建立</option>
          </select>
        </label>
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">球隊
          <select className={`${INPUT} mt-1 block`} value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">全部</option>{TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">日期從<input type="date" className={`${INPUT} mt-1 block`} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">到<input type="date" className={`${INPUT} mt-1 block`} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="ml-auto text-sm text-slate-500 dark:text-slate-400">符合 <b data-testid="total" className="text-slate-900 dark:text-white">{games.length}</b> 場</div>
      </div>

      {error && <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">{error}</div>}

      <ul data-testid="games" className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-slate-900">
        {shown.map((g) => {
          const clickable = g.status === 'available'
          return (
            <li key={g.uuid} data-testid="game" data-status={g.status} data-kind={g.kindCode} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-3 sm:grid-cols-[7.5rem_5rem_1fr_auto_auto] sm:px-5">
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{g.season !== Number(season) || !season ? `${g.season}/` : ''}{dateLabel(g.date)}<div className="text-xs font-normal text-slate-400">{timeOf(g.time)}</div></div>
              <div className="flex items-center gap-1.5 sm:order-none">
                <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-black ${KIND_STYLE[g.kindCode]}`}>{g.kindCode === 'G' ? '春訓' : g.kind}</span>
                <span className="font-mono text-xs text-slate-400">#{g.game_no}</span>
              </div>
              <div className="col-span-3 min-w-0 text-sm font-bold text-slate-900 dark:text-white sm:col-span-1">
                {g.away} <span className="font-mono tabular-nums text-cyan-600 dark:text-cyan-300">{g.away_score ?? '–'}</span>
                <span className="mx-1.5 text-xs font-semibold text-slate-400">@</span>
                {g.home} <span className="font-mono tabular-nums text-cyan-600 dark:text-cyan-300">{g.home_score ?? '–'}</span>
                {g.is_makeup && <span className="ml-2 rounded bg-fuchsia-500/15 px-1.5 py-0.5 text-[11px] font-bold text-fuchsia-600 dark:text-fuchsia-300">補賽</span>}
                {g.stadium && g.stadium !== 'TBD' && <span className="ml-2 text-xs font-normal text-slate-400">{g.stadium}</span>}
                {g.reason && g.status !== 'not_stored' && <div data-testid="reason" className="mt-0.5 text-xs font-normal text-slate-500 dark:text-slate-400">{g.reason}</div>}
              </div>
              <span className={`justify-self-start rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_STYLE[g.status]}`}>{g.status_label}</span>
              <div className="flex items-center gap-2 justify-self-end">
                {clickable ? (
                  <>
                    <button data-testid="view" onClick={() => setPicked(g)} className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400">查看數據</button>
                    <button data-testid="row-refetch" disabled={manual.busy} onClick={() => runManual({ season: g.season, kindCode: g.kindCode, gameNo: g.game_no })} title="重新向官網抓這一場並更新資料庫" className="text-xs font-semibold text-slate-500 hover:text-cyan-600 disabled:opacity-50 dark:text-slate-400">{manual.busy ? '抓取中…' : '重新抓取'}</button>
                    <a href={g.boxUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-slate-500 hover:text-cyan-600 dark:text-slate-400">官網 ↗</a>
                  </>
                ) : (
                  <>
                    {g.status === 'not_stored' && <button data-testid="row-ingest" disabled={manual.busy} onClick={() => runManual({ season: g.season, kindCode: g.kindCode, gameNo: g.game_no })} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-amber-300 disabled:opacity-50">{manual.busy ? '抓取中…' : '抓取'}</button>}
                  <button data-testid="why" onClick={() => setPicked(g)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-500 dark:border-slate-600 dark:text-slate-400">為什麼沒有？</button>
                  </>
                )}
              </div>
            </li>
          )
        })}
        {data && !shown.length && <li className="px-5 py-10 text-center text-sm text-slate-500">沒有符合的比賽</li>}
      </ul>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button className={MODAL_GHOST_BTN} disabled={page <= 1} onClick={() => setPage(page - 1)}>上一頁</button>
          <span data-testid="pager" className="text-slate-600 dark:text-slate-300">{page} / {pages}</span>
          <button className={MODAL_GHOST_BTN} disabled={page >= pages} onClick={() => setPage(page + 1)}>下一頁</button>
        </div>
      )}

      <BoxModal game={picked} onClose={() => setPicked(null)} />
    </div>
  )
}

const twTime = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–')
const ago = (iso) => {
  if (!iso) return '還沒有'
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (m < 1) return '剛剛'
  if (m < 60) return `${m} 分鐘前`
  if (m < 1440) return `${Math.floor(m / 60)} 小時 ${m % 60} 分鐘前`
  return `${Math.floor(m / 1440)} 天前`
}

// 寫入資料庫的狀況：已寫入幾場／還剩幾場、進行中、最近寫入、失敗清單、官網斷路器
function IngestPanel({ s, busy, at, onRefresh, manual, onManual, seasons }) {
  const [showErrors, setShowErrors] = useState(false)
  const [form, setForm] = useState({ season: '2026', kindCode: 'A', gameNo: '' })
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 15000); return () => clearInterval(t) }, []) // 讓「N 分鐘前」會動
  const box = 'rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900'
  if (!s) return <div data-testid="ingest-panel" className={`${box} text-sm text-slate-500`}>讀取寫入狀況中…</div>
  if (s.tableMissing) return <div data-testid="ingest-panel" className={`${box} text-sm text-amber-700 dark:text-amber-300`}>資料表還沒建立：請先在 Supabase 執行 supabase/migrations/20261204_cpbl_game_boxscores.sql</div>
  const pct = s.total ? Math.floor((s.finished / s.total) * 1000) / 10 : 0
  const days = s.missing / 144 // 每 10 分鐘 1 場 → 每天 144 場
  const eta = s.missing === 0 ? '' : days >= 1 ? `${Math.floor(days)} 天 ${Math.round((days % 1) * 24)} 小時` : `${Math.max(1, Math.round((s.missing * 10) / 60))} 小時`
  const kinds = [['A', '一軍'], ['D', '二軍'], ['G', '春訓']]
  return (
    <div data-testid="ingest-panel" className={`${box} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-black text-slate-900 dark:text-white">資料庫寫入狀況</h2>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>每 30 秒自動更新{at ? `・更新於 ${at.toLocaleTimeString('zh-TW', { hour12: false })}` : ''}</span>
          <button type="button" data-testid="ingest-refresh" onClick={onRefresh} disabled={busy} className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-white/10">{busy ? '更新中…' : '立即更新'}</button>
        </div>
      </div>

      <div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="font-bold text-slate-800 dark:text-slate-100">已寫入 <b data-testid="ingest-finished" className="font-mono text-lg text-cyan-600 dark:text-cyan-300">{s.finished}</b> / {s.total} 場已打完的比賽（{pct}%）</span>
          <span className="text-slate-500 dark:text-slate-400">待補 <b data-testid="ingest-missing" className="font-mono text-slate-800 dark:text-slate-100">{s.missing}</b> 場</span>
        </div>
        <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div data-testid="ingest-bar" className="h-full rounded-full bg-cyan-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
          {kinds.map(([k, label]) => <span key={k} className={`rounded-full px-2.5 py-1 ${KIND_STYLE[k]}`}>{label} {s.byKind[k].done}/{s.byKind[k].total}</span>)}
          {eta && !s.blocked && <span className="self-center font-normal text-slate-400">若每 10 分鐘補 1 場，約需 {eta}</span>}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span data-testid="ingest-inprogress" className="rounded-full bg-sky-500/15 px-2.5 py-1 font-bold text-sky-700 dark:text-sky-300">進行中（已抓、未結束）{s.inProgress}</span>
        <span data-testid="ingest-last-write" className="rounded-full bg-slate-500/15 px-2.5 py-1 font-bold text-slate-700 dark:text-slate-200">最近寫入：{ago(s.lastWriteAt)}{s.lastWriteAt ? `（${twTime(s.lastWriteAt)}）` : ''}</span>
        <button type="button" data-testid="ingest-errors" onClick={() => setShowErrors((v) => !v)} disabled={!s.errorCount}
          className={`rounded-full px-2.5 py-1 font-bold ${s.errorCount ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'}`}>
          {s.errorCount ? `抓取失敗 ${s.errorCount} 場 ${showErrors ? '▲' : '▼'}` : '沒有抓取失敗'}
        </button>
        {s.blocked
          ? <span data-testid="ingest-blocked" className="rounded-full bg-rose-500 px-2.5 py-1 font-bold text-white">官網擋住中・暫停到 {twTime(s.blocked.until)}</span>
          : <span data-testid="ingest-ok" className="rounded-full bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-700 dark:text-emerald-300">官網連線正常（斷路器未啟動）</span>}
      </div>
      {s.blocked?.reason && <p className="text-xs text-rose-600 dark:text-rose-300">{s.blocked.reason}。暫停期間排程不會再打官網，期滿後自動繼續。</p>}

      {showErrors && s.errors.length > 0 && (
        <ul data-testid="ingest-error-list" className="space-y-1 rounded-xl bg-rose-500/5 p-2 text-xs">
          {s.errors.map((e) => <li key={e.label} className="flex flex-wrap gap-x-2"><b className="text-slate-800 dark:text-slate-100">{e.label}</b><span className="text-slate-500">{twTime(e.at)}</span><span className="text-rose-600 dark:text-rose-300">{e.error}</span></li>)}
        </ul>
      )}

      <div data-testid="manual-box" className="space-y-2 rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-600">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">手動抓取（一次一場）</span>
          <button type="button" data-testid="manual-next" disabled={manual.busy} onClick={() => onManual({ mode: 'next' })}
            className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50">{manual.busy ? '抓取中…' : '抓下一場（補歷史）'}</button>
          <span className="text-xs text-slate-400">補歷史佇列裡最舊、還沒寫入的那一場</span>
        </div>
        <form className="flex flex-wrap items-end gap-2 text-xs" onSubmit={(e) => { e.preventDefault(); if (form.gameNo) onManual({ season: Number(form.season), kindCode: form.kindCode, gameNo: Number(form.gameNo) }) }}>
          <label className="font-bold text-slate-500 dark:text-slate-400">賽季
            <select data-testid="manual-season" className={`${INPUT} mt-1 block !py-1.5`} value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })}>{seasons.map((y) => <option key={y} value={y}>{y}</option>)}</select>
          </label>
          <label className="font-bold text-slate-500 dark:text-slate-400">賽事
            <select data-testid="manual-kind" className={`${INPUT} mt-1 block !py-1.5`} value={form.kindCode} onChange={(e) => setForm({ ...form, kindCode: e.target.value })}><option value="A">一軍</option><option value="D">二軍</option><option value="G">春訓</option></select>
          </label>
          <label className="font-bold text-slate-500 dark:text-slate-400">場次
            <input data-testid="manual-no" type="number" min="1" max="9999" inputMode="numeric" placeholder="例如 308" className={`${INPUT} mt-1 block w-28 !py-1.5`} value={form.gameNo} onChange={(e) => setForm({ ...form, gameNo: e.target.value })} />
          </label>
          <button type="submit" data-testid="manual-one" disabled={manual.busy || !form.gameNo} className="rounded-lg border border-cyan-500 px-3 py-1.5 font-bold text-cyan-700 hover:bg-cyan-500/10 disabled:opacity-50 dark:text-cyan-300">抓取這一場</button>
        </form>
        {manual.result && (
          <div data-testid="manual-result" className={`rounded-lg px-3 py-2 text-xs font-semibold ${manual.result.outcome === 'ok' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : manual.result.outcome === 'nothing' ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300' : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'}`}>
            {manual.result.outcome === 'ok' && manual.result.summary
              ? <>✓ 已寫入 {manual.result.game}：{manual.result.summary.away} {manual.result.summary.awayRuns} – {manual.result.summary.homeRuns} {manual.result.summary.home}（{manual.result.summary.statusText}{manual.result.summary.finished ? '，已結束' : '，進行中'}，第 {manual.result.summary.fetchCount} 次寫入）</>
              : <>{manual.result.outcome === 'ok' ? '✓' : manual.result.outcome === 'nothing' ? 'ℹ' : '✗'} {manual.result.game ? `${manual.result.game}：` : ''}{manual.result.message}</>}
            {(manual.result.via || manual.result.elapsedMs) && (
              <span data-testid="manual-meta" className="ml-2 font-normal opacity-80">
                {manual.result.via === 'scrapedo' ? '・透過 Scrape.do' : manual.result.via === 'direct' ? '・直接連官網' : ''}
                {manual.result.scrapeDo ? `，扣 ${manual.result.scrapeDo.credits} credits，剩餘 ${manual.result.scrapeDo.remaining ?? '?'}` : ''}
                {manual.result.elapsedMs ? `，耗時 ${(manual.result.elapsedMs / 1000).toFixed(1)} 秒` : ''}
              </span>
            )}
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 text-xs font-bold text-slate-500 dark:text-slate-400">最近寫入</div>
        {s.recent.length === 0
          ? <p className="text-xs text-slate-400">還沒有任何比賽寫入資料庫（比賽開打後由排程抓進來，或用補歷史指令）。</p>
          : <ul className="divide-y divide-slate-100 text-xs dark:divide-white/5">
              {s.recent.map((r) => (
                <li key={`${r.label}-${r.fetchedAt}`} data-testid="ingest-recent-row" className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
                  <span className="w-24 font-mono text-slate-500">{twTime(r.fetchedAt)}</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">{r.label}</span>
                  <span className={`rounded px-1.5 py-0.5 font-bold ${r.finished ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'}`}>{r.finished ? '已結束' : '進行中'}</span>
                  <span className="text-slate-400">第 {r.fetchCount} 次寫入</span>
                </li>
              ))}
            </ul>}
      </div>
    </div>
  )
}

function BoxModal({ game, onClose }) {
  const [state, setState] = useState({ loading: false, d: null, err: '' })
  const available = game?.status === 'available'
  useEffect(() => {
    setState({ loading: false, d: null, err: '' }) // 換一場比賽：先清掉上一場的數據，避免殘留
    if (!game || !available) return
    let off = false
    setState({ loading: true, d: null, err: '' })
    fetch(`/api/cpbl/live?year=${game.season}&kindCode=${game.kindCode}&gameSno=${game.game_no}`).then((r) => r.json())
      .then((j) => !off && setState({ loading: false, d: j.success ? j : null, err: j.success ? '' : j.error || '讀取失敗' }))
      .catch(() => !off && setState({ loading: false, d: null, err: '讀取失敗' }))
    return () => { off = true }
  }, [game, available])
  if (!game) return null
  const d = state.d
  return (
    <ModalShell isOpen onClose={onClose} maxWidth="max-w-4xl" title={`${game.away} @ ${game.home}`} subtitle={`${game.season} ${game.kind} #${game.game_no}・${game.date}`}
      footer={game.boxUrl ? <a href={game.boxUrl} target="_blank" rel="noreferrer" className={MODAL_GHOST_BTN}>到官網看 ↗</a> : null}>
      {!available && (
        <div data-testid="unavailable" className="space-y-2 py-4 text-center">
          <span className={`inline-block rounded-full px-3 py-1 text-sm font-bold ${STATUS_STYLE[game.status]}`}>{game.status_label}</span>
          <p className="text-sm text-slate-600 dark:text-slate-300">{game.reason}</p>
          {!game.boxUrl && <p className="text-xs text-slate-400">查詢用的官網網址：{`year=${game.season}&kindCode=${game.kindCode}&gameSno=${game.game_no}`}（目前不會開啟）</p>}
        </div>
      )}
      {available && state.loading && <div className="py-10 text-center text-sm text-slate-500">讀取官網數據中…</div>}
      {available && state.err && <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">{state.err}</div>}
      {available && d && <BoxBody d={d} />}
    </ModalShell>
  )
}


// 可左右移動的表格（表格比容器寬時才有作用）：
//   · 手機：手指左右滑（原生）  · 電腦：滑鼠按住拖曳、觸控板橫向滑、Shift＋滾輪、或點兩側的 ‹ › 按鈕
//   · 常駐可見的捲軸，加上「左右滑動／拖曳看更多」提示
function ScrollTable({ children }) {
  const ref = useRef(null)
  const drag = useRef(null)
  const [pos, setPos] = useState({ left: false, right: false })
  const check = () => { const e = ref.current; if (e) setPos({ left: e.scrollLeft > 4, right: e.scrollWidth - e.clientWidth - e.scrollLeft > 4 }) }
  useEffect(() => { check(); window.addEventListener('resize', check); return () => window.removeEventListener('resize', check) }, [])
  const nudge = (dir) => ref.current?.scrollBy({ left: dir * Math.max(160, ref.current.clientWidth * 0.6), behavior: 'smooth' })
  const onDown = (e) => { if (e.pointerType !== 'mouse' || e.button !== 0) return; drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false } }
  const onMove = (e) => {
    const d = drag.current; if (!d) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) < 4) return
    if (!d.moved) { d.moved = true; ref.current.setPointerCapture?.(e.pointerId); ref.current.style.cursor = 'grabbing'; ref.current.style.userSelect = 'none' }
    ref.current.scrollLeft = d.left - dx
  }
  const onUp = (e) => { if (!drag.current) return; ref.current.releasePointerCapture?.(e.pointerId); ref.current.style.cursor = ''; ref.current.style.userSelect = ''; drag.current = null }
  const can = pos.left || pos.right
  const arrow = 'absolute top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-cyan-500/40 bg-slate-900/85 text-lg font-black text-cyan-300 shadow-lg backdrop-blur hover:bg-cyan-500 hover:text-slate-950'
  return (
    <div className="relative">
      <div ref={ref} data-testid="scroll-table" onScroll={check} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        className={`overflow-x-auto overscroll-x-contain rounded-lg pb-2 [-webkit-overflow-scrolling:touch] [scrollbar-width:thin] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-slate-500/15 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-cyan-500/60 ${can ? 'cursor-grab' : ''}`}
        style={{ touchAction: 'pan-x pan-y' }}>{children}</div>
      {pos.left && <button type="button" data-testid="scroll-left" aria-label="向左捲動" onClick={() => nudge(-1)} className={`${arrow} left-1`}>‹</button>}
      {pos.right && <button type="button" data-testid="scroll-right" aria-label="向右捲動" onClick={() => nudge(1)} className={`${arrow} right-1`}>›</button>}
      {can && <div data-testid="scroll-hint" className="mt-0.5 text-center text-[11px] text-slate-400">← 左右滑動／拖曳看更多 →</div>}
    </div>
  )
}

// 每局打席結果的顏色：安打類（含全壘打、場內全壘打「內全」、場地安打）＋RBI 紅色、保送類（四壞／故四／死球）與犧牲打類（犧短／犧飛／犧短誤／界犧飛）黃色、其餘（出局、野選、失誤…）灰色
const HIT_RESULTS = new Set(['一安', '二安', '三安', '內安', '場安', '場二', '全打', '內全'])
const WALK_RESULTS = new Set(['四壞', '故四', '死球'])
const isYellow = (r) => WALK_RESULTS.has(r) || r.includes('犧') // 保送類＋所有犧牲打（犧短、犧飛、犧短誤、界犧飛…）
const resultClass = (r) => (HIT_RESULTS.has(r) ? 'font-black text-red-500 dark:text-red-400' : isYellow(r) ? 'font-bold text-yellow-600 dark:text-yellow-300' : 'text-slate-400 dark:text-slate-500')
const RBI_BADGE = 'rounded bg-red-500 text-white'

const BADGE = 'ml-1.5 inline-block rounded px-1.5 py-0.5 align-middle text-[11px] font-black leading-none'
const DECISION_BADGE = 'ml-1.5 inline-block min-w-[1.5rem] rounded-md px-2 py-1 text-center align-middle text-sm font-black leading-none shadow-md'
const DECISION_STYLE = {
  W: 'bg-emerald-500 text-white',
  L: 'bg-rose-500 text-white',
  S: 'bg-sky-500 text-white',
  H: 'bg-amber-400 text-slate-900',
}

// 打者／投手表的數據欄（官網資料裡有的都列出來，所以表格會比視窗寬，需要左右滑動）
const avg3 = (v) => (v === null || v === undefined ? '–' : v.toFixed(3).replace(/^0/, ''))
const BAT_COLS = [
  ['打席', (b) => b.plate_appearances], ['打數', (b) => b.at_bats], ['得分', (b) => b.runs], ['安打', (b) => b.hits], ['打點', (b) => b.rbis],
  ['二安', (b) => b.doubles], ['三安', (b) => b.triples], ['全壘打', (b) => b.home_runs], ['壘打數', (b) => b.total_bases],
  ['四壞', (b) => b.walks], ['故四', (b) => b.ibb], ['死球', (b) => b.hbp], ['三振', (b) => b.strikeouts],
  ['犧短', (b) => b.sacrifice_bunts], ['犧飛', (b) => b.sacrifice_flies], ['雙殺', (b) => b.double_plays],
  ['盜壘', (b) => b.stolen_bases], ['盜失', (b) => b.caught_stealing], ['失誤', (b) => b.errors], ['打擊率', (b) => avg3(b.season_avg)],
]
const PIT_COLS = [
  ['局數', (p) => p.innings_pitched], ['被安打', (p) => p.hits_allowed], ['三振', (p) => p.strikeouts], ['四壞', (p) => p.walks], ['失分', (p) => p.runs_allowed], ['自責', (p) => p.earned_runs], ['球數', (p) => p.pitches_thrown],
  ['面對打者', (p) => p.batters_faced], ['好球數', (p) => p.strikes_thrown], ['被全壘打', (p) => p.home_runs_allowed], ['故四', (p) => p.ibb], ['死球', (p) => p.hbp], ['暴投', (p) => p.wild_pitches], ['投手犯規', (p) => p.balks], ['球速', (p) => p.max_speed ?? '–'],
]

// 左邊固定（棒次／順序 + 球員名字），往右滑看數據時還看得到是誰；固定的格子需要不透明背景
const STICK_1 = 'sticky left-0 z-10 w-9 min-w-[2.25rem] whitespace-nowrap bg-inherit sm:w-12 sm:min-w-[3rem]'
const STICK_2 = 'sticky left-9 z-10 w-24 min-w-[6rem] max-w-[6rem] whitespace-nowrap bg-inherit shadow-[2px_0_0_0_rgba(100,116,139,0.3)] sm:left-12 sm:w-28 sm:min-w-[7rem] sm:max-w-[7rem]'
// 打者表的第三個固定欄（守位）：固定欄的寬度要固定，後面欄位的 left 才對得上（sm 以上 3rem + 7rem = left-40）。
// 手機太窄，只固定「棒次＋打者」（2.25rem + 6rem），守位從 sm 起才固定；陰影只放在最後一個固定欄
const STICK_2_NOSHADOW = 'sticky left-9 z-10 w-24 min-w-[6rem] max-w-[6rem] whitespace-nowrap bg-inherit max-sm:shadow-[2px_0_0_0_rgba(100,116,139,0.3)] sm:left-12 sm:w-28 sm:min-w-[7rem] sm:max-w-[7rem]'
const STICK_3 = 'whitespace-nowrap bg-inherit sm:sticky sm:left-40 sm:z-10 sm:w-24 sm:min-w-[6rem] sm:shadow-[2px_0_0_0_rgba(100,116,139,0.3)]'
const HEAD_BG = 'bg-slate-100 dark:bg-slate-800'
const TH = 'px-2 py-1.5 text-right font-bold first:text-left'
const TD = 'px-2 py-1.5 text-right font-mono tabular-nums first:text-left first:font-sans first:font-semibold'


// 出局數（●＝已有幾人出局）
function OutDots({ n }) {
  return <span className="inline-flex gap-[3px]" title={`${n} 人出局`}>{[0, 1, 2].map((i) => <span key={i} className={`h-1 w-1 rounded-full ${i < n ? 'bg-rose-500' : 'bg-slate-400/40'}`} />)}</span>
}
// 壘包（有人的壘填色）：二壘在上、三壘在左、一壘在右
function Diamond({ bases }) {
  const cls = (on) => (on ? 'fill-amber-400 stroke-amber-500' : 'fill-transparent stroke-slate-400/60')
  return (
    <svg viewBox="0 0 24 20" className="h-3 w-[14px]" aria-hidden="true">
      <rect x="9" y="1" width="6" height="6" transform="rotate(45 12 4)" className={cls(bases.second)} strokeWidth="1.2" />
      <rect x="2.5" y="8" width="6" height="6" transform="rotate(45 5.5 11)" className={cls(bases.third)} strokeWidth="1.2" />
      <rect x="15.5" y="8" width="6" height="6" transform="rotate(45 18.5 11)" className={cls(bases.first)} strokeWidth="1.2" />
    </svg>
  )
}
const basesText = (b) => ([b.first && '一壘', b.second && '二壘', b.third && '三壘'].filter(Boolean).join('、') || '無人上壘')

// 點打席格子後顯示的細節：局面（打前／打後出局、壘上）、結果、打點、完整轉播文字
function PaDetail({ pick, onClose }) {
  const { a, name } = pick
  return (
    <div data-testid="pa-detail" className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="font-black">{a.inning} 局{a.half === 'top' ? '上' : '下'}・{name}{a.pitcher && <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">對 {a.pitcher}（{a.pitchCount} 球）</span>}</div>
        <button type="button" onClick={onClose} className="shrink-0 rounded-full px-2 text-slate-400 hover:bg-slate-500/20" aria-label="關閉">✕</button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded-md bg-slate-500/15 px-2 py-1 font-black ${resultClass(a.result)}`}>{a.result}</span>
        <span className="flex items-center gap-1.5 rounded-md bg-slate-500/15 px-2 py-1">打前 <OutDots n={a.outsBefore} />{a.outsBefore} 出局</span>
        <span className="flex items-center gap-1.5 rounded-md bg-slate-500/15 px-2 py-1">壘上 <Diamond bases={a.bases} />{basesText(a.bases)}</span>
        <span className="flex items-center gap-1.5 rounded-md bg-slate-500/15 px-2 py-1">打後 <OutDots n={a.outsAfter} />{a.outsAfter} 出局</span>
        {a.rbi > 0 && <span className={`${RBI_BADGE} px-2 py-1 font-black`}>{a.rbi}RBI</span>}
        {a.runsScored > 0 && <span className="rounded-md bg-slate-500/15 px-2 py-1">{a.runsScored} 人得分</span>}
      </div>
      {a.text && <p className="mt-2 whitespace-pre-line text-slate-700 dark:text-slate-200">{a.text}</p>}
    </div>
  )
}

function BoxBody({ d }) {
  const [side, setSide] = useState(1) // 1＝客隊、2＝主隊：兩隊用按鈕切換，一次只看一隊
  const [pick, setPick] = useState(null) // 點到的打席 { key, a, name }
  const [view, setView] = useState('log') // log＝逐局記錄（每局打席結果）、stats＝數據統計（打者／投手統計欄）；兩者分開顯示
  const inn = Math.max(9, d.away.innings.length, d.home.innings.length)
  const batInn = Math.max(inn, ...d.batters.flatMap((b) => b.atBats.map((a) => a.inning)))
  const line = (t) => (
    <tr key={t.teamCode} className="border-t border-slate-100 dark:border-white/5">
      <td className="px-2 py-1.5 text-left font-semibold">{t.teamName}</td>
      {Array.from({ length: inn }, (_, i) => <td key={i} className="px-2 py-1.5 text-center font-mono">{t.innings[i] ?? ''}</td>)}
      <td className="px-2 py-1.5 text-center font-mono font-black text-cyan-600 dark:text-cyan-300">{t.runs}</td><td className="px-2 py-1.5 text-center font-mono">{t.hits}</td><td className="px-2 py-1.5 text-center font-mono">{t.errors}</td>
    </tr>
  )
  return (
    <div data-testid="box-body" className="space-y-5 text-sm text-slate-800 dark:text-slate-100">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-700 dark:text-emerald-300">{d.statusText}</span>
        {d.field && <span>{d.field}</span>}
        {d.stored?.fetchedAt && <span data-testid="fetched-at">資料更新於 {new Date(d.stored.fetchedAt).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}{d.stored.finished ? '（比賽已結束，不再更新）' : '（比賽進行中，每 5 分鐘更新）'}</span>}
        {d.winningPitcher && <span>勝投 {d.winningPitcher}</span>}{d.losingPitcher && <span>敗投 {d.losingPitcher}</span>}{d.savePitcher && <span>救援 {d.savePitcher}</span>}
      </div>
      <ScrollTable><table className="w-full min-w-[36rem] text-xs sm:text-sm">
        <thead className="bg-slate-50 text-slate-500 dark:bg-white/5 dark:text-slate-400"><tr><th className="px-2 py-1.5 text-left">&nbsp;</th>{Array.from({ length: inn }, (_, i) => <th key={i} className="px-2 py-1.5 text-center">{i + 1}</th>)}<th className="px-2 py-1.5 text-center">R</th><th className="px-2 py-1.5 text-center">H</th><th className="px-2 py-1.5 text-center">E</th></tr></thead>
        <tbody>{line(d.away)}{line(d.home)}</tbody>
      </table></ScrollTable>
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/5">
        {[d.away, d.home].map((tm) => (
          <button key={tm.teamCode} type="button" role="tab" aria-selected={side === tm.visitingHomeType} data-testid={`team-${tm.visitingHomeType}`} onClick={() => { setSide(tm.visitingHomeType); setPick(null) }}
            className={`rounded-lg px-3 py-2 text-sm font-bold transition-colors ${side === tm.visitingHomeType ? 'bg-cyan-500 text-slate-950 shadow' : 'text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-white/10'}`}>
            <span className="mr-1.5 text-[11px] font-semibold opacity-70">{tm.visitingHomeType === 1 ? '客' : '主'}</span>{tm.teamName}
          </button>
        ))}
      </div>
      <div role="tablist" className="flex flex-wrap items-center gap-2">
        {[['log', '逐局記錄'], ['stats', '數據統計']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} data-testid={`view-${k}`} onClick={() => { setView(k); setPick(null) }}
            className={`rounded-full border px-4 py-1.5 text-sm font-bold transition-colors ${view === k ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-400 dark:hover:bg-white/5'}`}>{label}</button>
        ))}
        {view === 'log' && <span data-testid="legend" className="text-[11px] text-slate-400">圓點＝打席開始時的出局數｜菱形＝壘上有人｜結果右下的紅色數字＝該打席的打點（RBI）｜點格子看轉播文字</span>}
      </div>
      {[side === 1 ? d.away : d.home].map((t) => (
        <div key={t.teamCode} className="space-y-3">
          <ScrollTable><table className={`w-full text-xs sm:text-sm ${view === 'log' ? 'min-w-[40rem]' : 'min-w-[56rem]'}`}>
            <thead className="text-slate-500 dark:text-slate-400"><tr className={HEAD_BG}><th className={`${TH} ${STICK_1}`}>棒次</th><th className={`${TH} ${STICK_2_NOSHADOW} !text-left`}>打者</th><th className={`${TH} ${STICK_3} !text-left`}>守位</th>{view === 'log' ? Array.from({ length: batInn }, (_, i) => <th key={`i${i}`} className="px-1 py-1.5 text-center font-bold">{i + 1}</th>) : BAT_COLS.map(([h]) => <th key={h} className={`${TH} whitespace-nowrap`}>{h}</th>)}</tr></thead>
            <tbody>{d.batters.filter((b) => b.visitingHomeType === t.visitingHomeType).map((b) => (
              <tr key={b.playerCode} data-testid="batter" data-order={b.battingOrder ?? ''} className={`border-t border-slate-100 dark:border-white/5 ${b.starter ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-800'}`}>
                <td className={`${TD} ${STICK_1} text-slate-500`}>{b.starter ? b.battingOrder ?? '' : ''}</td>
                <td className={`${TD} ${STICK_2_NOSHADOW} !text-left ${b.starter ? '' : 'pl-5'}`}>{b.name}</td>
                <td className={`${TD} ${STICK_3} !text-left text-xs text-slate-500 dark:text-slate-400`}>{b.positions.join(' → ')}</td>
                {view === 'log' ? (Array.from({ length: batInn }, (_, i) => {
                  const rs = b.atBats.map((x, idx) => ({ x, key: `${b.playerCode}-${idx}` })).filter(({ x }) => x.inning === i + 1)
                  return (
                    <td key={`i${i}`} data-testid="inning-cell" className="min-w-[5rem] px-1 py-1 text-center align-top text-xs sm:text-sm">
                      {rs.map(({ x, key }) => (
                        <button key={key} type="button" data-testid="pa" data-key={key} onClick={() => setPick(pick?.key === key ? null : { key, a: x, name: b.name })}
                          className={`relative block w-full rounded-md px-1 pb-1 pt-1 text-center hover:bg-cyan-500/10 ${pick?.key === key ? 'bg-cyan-500/15 ring-1 ring-cyan-400' : ''} ${rs.length > 1 ? 'border-t border-slate-500/20 first:border-t-0' : ''}`}>
                          <div className="flex justify-center">
                            <span className={`relative inline-block whitespace-nowrap ${resultClass(x.result)}`}>
                              {x.result}
                              {x.rbi > 0 && <span data-testid="rbi" title={`${x.rbi} 分打點（RBI）`} aria-label={`${x.rbi}RBI`} className="pointer-events-none absolute -bottom-1 -right-3.5 inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-red-600 px-[3px] text-[10px] font-black leading-none text-white shadow ring-1 ring-red-300/40 dark:bg-red-500 dark:ring-red-950">{x.rbi}</span>}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-col items-center gap-px"><Diamond bases={x.bases} /><OutDots n={x.outsBefore} /></div>
                        </button>
                      ))}
                    </td>
                  )
                })
                ) : BAT_COLS.map(([h, f]) => <td key={h} className={TD}>{f(b)}</td>)}</tr>
            ))}</tbody>
          </table></ScrollTable>
          {view === 'log' && pick && <PaDetail pick={pick} onClose={() => setPick(null)} />}
          {view === 'stats' && <ScrollTable><table className="w-full min-w-[58rem] text-xs sm:text-sm">
            <thead className="text-slate-500 dark:text-slate-400"><tr className={HEAD_BG}><th className={`${TH} ${STICK_1}`}>順序</th><th className={`${TH} ${STICK_2} !text-left`}>投手</th>{PIT_COLS.map(([h]) => <th key={h} className={`${TH} whitespace-nowrap`}>{h}</th>)}</tr></thead>
            <tbody>{d.pitchers.filter((p) => p.visitingHomeType === t.visitingHomeType).map((p) => (
              <tr key={p.playerCode} data-testid="pitcher" className="border-t border-slate-100 bg-white dark:border-white/5 dark:bg-slate-900"><td className={`${TD} ${STICK_1} text-slate-500`}>{p.order}</td><td className={`${TD} ${STICK_2} !text-left`}>{p.name}<span className={`${BADGE} bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300`}>{p.role}</span>{[p.decision, p.save && 'S', p.hold && 'H'].filter(Boolean).map((x) => <span key={x} data-testid="decision" className={`${DECISION_BADGE} ${DECISION_STYLE[x]}`}>{x}</span>)}</td>{PIT_COLS.map(([h, f]) => <td key={h} className={TD}>{f(p)}</td>)}</tr>
            ))}</tbody>
          </table></ScrollTable>}
        </div>
      ))}
    </div>
  )
}
