'use client'

// 官網比賽數據（後台）：cpbl_schedule 的全部比賽，一軍／二軍／熱身賽（春訓）。
//   · 「查看數據」直接在這裡看官網的逐局比分與打擊／投球成績（走 /api/cpbl/live）
//   · 官網還沒建立的賽季（例如 2027）、延賽、還沒開打的比賽不會給官網連結，改成顯示原因，不讓人點進去只看到「不存在」
import AdminAccessDenied from '@/components/admin/AdminAccessDenied'
import useConfirm from '@/lib/client/useConfirm'
import Dropdown from '@/components/Dropdown'
import { CpblGameDetail } from '@/components/CpblBoxView'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'
import ModalShell, { MODAL_GHOST_BTN } from '@/components/ModalShell'
import { FormHero } from '@/components/leagueForm/ui'
import { getUsernameInfo } from '@/lib/client/usernameClient'
import useVisiblePolling from '@/hooks/useVisiblePolling'
import { listBoxGames, getIngestSummary, manualIngest, settle } from '@/lib/client/api/adminCpbl'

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

export default function BoxGamesPanel() {
  const { askConfirm, dialog } = useConfirm()
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [denied, setDenied] = useState(false)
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
      if (!(d?.is_admin ?? d?.isAdmin)) { setDenied(true); return }
      setReady(true)
    }).catch(() => router.push('/login'))
  }, [router])

  // 清單：篩選條件改變時重新載入（回到第 1 頁）；寫入資料庫有新進度時自動重新載入（維持目前頁碼）
  const paramsRef = useRef({})
  paramsRef.current = { season, kind, status, team, from, to }
  const reqId = useRef(0)
  const loadList = useCallback((resetPage) => {
    const id = ++reqId.current
    const q = Object.fromEntries(Object.entries(paramsRef.current).filter(([, v]) => v))
    return settle(listBoxGames(q)).then((j) => {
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
      const j = await settle(getIngestSummary())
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
      j = await settle(manualIngest(body))
    } catch { j = { success: false, outcome: 'error', message: '連線失敗，請稍後再試' } }
    if (j.outcome === 'paused' && !body.force) {
      if (await askConfirm({ title: '官網暫停中', message: `${j.message}\n\n仍要強制嘗試嗎？`, confirmText: '強制嘗試', tone: 'danger' })) return runManual({ ...body, force: true })
    }
    setManual({ busy: false, result: j })
    loadIngest(); loadList(false)
  }, [loadIngest, loadList, askConfirm])

  useEffect(() => {
    if (!ready) return
    loadIngest()
  }, [ready, loadIngest])
  useVisiblePolling(loadIngest, 30000, ready) // 分頁在背景時暫停輪詢，回到前景立刻補抓

  const games = useMemo(() => data?.games || [], [data])
  const pages = Math.max(1, Math.ceil(games.length / PAGE_SIZE))
  const shown = useMemo(() => games.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [games, page])
  const sc = data?.counts?.bySeason || {}

  if (denied) return <AdminAccessDenied />
  if (!ready) return <PageLoader />

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:py-8">
      {dialog}
      <FormHero eyebrow="CPBL" title="官網比賽數據" subtitle="cpbl_schedule 的全部比賽。點「查看數據」看官網的逐局比分與打擊／投球成績。" />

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
          <Dropdown data-testid="f-season" className={`${INPUT} mt-1 block`} value={season} onChange={(e) => setSeason(e.target.value)}>
            <option value="">全部</option>{(data?.seasons || ['2026']).map((y) => <option key={y} value={y}>{y}</option>)}
          </Dropdown>
        </label>
        <div className="text-xs font-bold text-slate-500 dark:text-slate-400">賽事
          <div className="mt-1 flex overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
            {KINDS.map((k) => <button key={k.key} data-testid={`f-kind-${k.key || 'all'}`} onClick={() => setKind(k.key)} className={`px-3 py-2 text-sm font-semibold ${kind === k.key ? 'bg-cyan-500 text-slate-950' : 'bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{k.label}</button>)}
          </div>
        </div>
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">狀態
          <Dropdown data-testid="f-status" className={`${INPUT} mt-1 block`} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部</option><option value="available">可查看</option><option value="not_stored">尚未抓取</option><option value="upcoming">尚未開打</option><option value="postponed">延賽</option><option value="not_created">官網尚未建立</option>
          </Dropdown>
        </label>
        <label className="text-xs font-bold text-slate-500 dark:text-slate-400">球隊
          <Dropdown className={`${INPUT} mt-1 block`} value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">全部</option>{TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
          </Dropdown>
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
            <Dropdown data-testid="manual-season" className={`${INPUT} mt-1 block !py-1.5`} value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })}>{seasons.map((y) => <option key={y} value={y}>{y}</option>)}</Dropdown>
          </label>
          <label className="font-bold text-slate-500 dark:text-slate-400">賽事
            <Dropdown data-testid="manual-kind" className={`${INPUT} mt-1 block !py-1.5`} value={form.kindCode} onChange={(e) => setForm({ ...form, kindCode: e.target.value })}><option value="A">一軍</option><option value="D">二軍</option><option value="G">春訓</option></Dropdown>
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
  if (!game) return null
  const available = game.status === 'available'
  const g = { year: game.season, kindCode: game.kindCode, gameNo: game.game_no, uuid: game.uuid, away: game.away, home: game.home, awayScore: game.away_score, homeScore: game.home_score }
  return (
    <ModalShell isOpen onClose={onClose} maxWidth="max-w-4xl" title={`${game.away} @ ${game.home}`} subtitle={`${game.season} ${game.kind} #${game.game_no}・${game.date}`}
      footer={game.boxUrl ? <a href={game.boxUrl} target="_blank" rel="noreferrer" className={MODAL_GHOST_BTN}>到官網看 ↗</a> : null}>
      {!available && (
        <div data-testid="unavailable" className="mb-4 space-y-2 py-2 text-center">
          <span className={`inline-block rounded-full px-3 py-1 text-sm font-bold ${STATUS_STYLE[game.status]}`}>{game.status_label}</span>
          <p className="text-sm text-slate-600 dark:text-slate-300">{game.reason}</p>
          {!game.boxUrl && <p className="text-xs text-slate-400">查詢用的官網網址：{`year=${game.season}&kindCode=${game.kindCode}&gameSno=${game.game_no}`}（目前不會開啟）</p>}
        </div>
      )}
      <CpblGameDetail game={g} withLive={available} />
    </ModalShell>
  )
}
