'use client'
import Dropdown from '@/components/Dropdown'
import { useEffect, useMemo, useState } from 'react'
import { Empty, Loading, Panel, fmtTime } from './ui'
import { errMsg } from '@/lib/client/clientError'

const TYPES = {
  ADD: { label: 'Add', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
  DROP: { label: 'Drop', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' },
  'WAIVER ADD': { label: 'Waiver Add', cls: 'bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300' },
  'WAIVER DROP': { label: 'Waiver Drop', cls: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300' },
  TRADE: { label: '交易', cls: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300' },
}
const typeMeta = (t) => TYPES[t] || { label: t, cls: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300' }
const PAGE = 100

// 名詞：「玩家」＝聯盟裡的人（暱稱）；「球員」＝棒球選手。兩個分開、各自標示，避免擠在同一行分不清楚。
const COLS = 'sm:grid-cols-[6.5rem_7.5rem_minmax(8rem,13rem)_minmax(0,1fr)]'
const LABEL = 'mr-1.5 inline-block text-[11px] font-bold tracking-wider text-slate-400 dark:text-slate-500 sm:hidden'

function PlayerTag({ p }) {
  return <span><b className="text-slate-900 dark:text-white">{p.name}</b>{p.team && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500 dark:bg-white/10 dark:text-slate-400">{p.team}</span>}</span>
}

// 異動紀錄：新增、釋出、Waiver、交易。可依類型、玩家、球員名稱篩選。
export default function TransactionsTab({ leagueId, data }) {
  const [state, setState] = useState({ loading: true, error: '', rows: [], counts: {} })
  const [type, setType] = useState('ALL')
  const [manager, setManager] = useState('')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/history/${leagueId}/transactions`).then((r) => r.json()).then((j) => {
      if (cancelled) return
      setState(j.success ? { loading: false, error: '', rows: j.transactions, counts: j.counts } : { loading: false, error: j.error || '讀取失敗', rows: [], counts: {} })
    }).catch((e) => !cancelled && setState({ loading: false, error: errMsg(e), rows: [], counts: {} }))
    return () => { cancelled = true }
  }, [leagueId])

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return state.rows.filter((e) => {
      if (type !== 'ALL' && !(e.type === 'TRADE' && e.sides ? e.type === type : e.items.some((i) => i.type === type))) return false
      const managers = e.type === 'TRADE' && e.sides ? e.sides.map((s) => s.manager.manager_id) : [e.manager?.manager_id]
      if (manager && !managers.includes(manager)) return false
      if (kw) {
        const names = e.type === 'TRADE' && e.sides ? e.sides.flatMap((s) => s.players.map((p) => p.name)) : e.items.map((i) => i.player?.name)
        if (!names.some((n) => String(n || '').toLowerCase().includes(kw))) return false
      }
      return true
    })
  }, [state.rows, type, manager, q])

  if (state.loading) return <Loading />
  if (state.error) return <Empty title="無法顯示異動" text={state.error} />
  if (!state.rows.length) return <Empty title="這個聯盟沒有異動紀錄" />
  const shown = filtered.slice(0, limit)
  const chip = (active) => `rounded-full border px-3 py-1 text-xs font-bold transition-colors ${active ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'}`
  return (
    <Panel title="異動紀錄" description={`共 ${state.rows.length} 則（交易的雙方、同時間的 Add 與 Drop 各合併成一則）`} testid="transactions-panel"
      right={<span className="text-xs text-slate-500 dark:text-slate-400" data-testid="tx-shown">符合 {filtered.length} 則</span>}>
      <div className="space-y-3 border-b border-slate-200 px-4 py-3 dark:border-white/10 sm:px-6">
        <div className="flex flex-wrap gap-2">
          <button type="button" data-testid="tx-type-ALL" onClick={() => { setType('ALL'); setLimit(PAGE) }} className={chip(type === 'ALL')}>全部 {state.rows.length}</button>
          {Object.keys(TYPES).filter((t) => state.counts[t]).map((t) => (
            <button key={t} type="button" data-testid={`tx-type-${t}`} onClick={() => { setType(t); setLimit(PAGE) }} className={chip(type === t)}>{TYPES[t].label} {state.counts[t]}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Dropdown data-testid="tx-manager" value={manager} onChange={(e) => { setManager(e.target.value); setLimit(PAGE) }} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 dark:border-white/15 dark:bg-slate-800 dark:text-white">
            <option value="">所有玩家</option>
            {data.members.map((m) => <option key={m.manager_id} value={m.manager_id}>{m.nickname}</option>)}
          </Dropdown>
          <input data-testid="tx-search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} placeholder="搜尋球員名稱" className="min-w-[10rem] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 placeholder-slate-400 dark:border-white/15 dark:bg-slate-800 dark:text-white" />
        </div>
      </div>
      {!filtered.length ? <div className="p-6"><Empty title="沒有符合條件的異動" /></div> : (
        <>
          {/* 桌面版的欄位標題；手機版每一列自己有「玩家」「球員」標籤 */}
          <div aria-hidden className={`hidden gap-x-4 border-b border-slate-100 bg-slate-50 px-6 py-2 text-xs font-black tracking-wider text-slate-500 dark:border-white/5 dark:bg-white/5 dark:text-slate-400 sm:grid ${COLS}`}>
            <span>時間</span><span>類型</span><span>玩家</span><span>球員</span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {shown.map((e) => {
              const isTrade = e.type === 'TRADE' && e.sides
              const meta = typeMeta(e.type)
              return (
                <li key={e.id} data-testid="tx-row" data-type={e.type} className="px-4 py-3 odd:bg-white even:bg-slate-50 dark:odd:bg-transparent dark:even:bg-white/[0.09] sm:px-6">
                  <div className={`grid gap-x-4 gap-y-1.5 sm:items-start ${COLS}`}>
                    <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400 sm:pt-1">{fmtTime(e.time)}</span>
                    {isTrade ? (
                      <span><span className={`inline-block rounded-md px-2 py-0.5 text-xs font-black ${meta.cls}`}>{meta.label}</span></span>
                    ) : (
                      <span className="flex flex-col gap-1.5">
                        {e.items.map((i) => (
                          <span key={i.id} className="flex min-h-[1.5rem] items-center"><span className={`inline-block rounded-md px-2 py-0.5 text-xs font-black ${typeMeta(i.type).cls}`}>{typeMeta(i.type).label}</span></span>
                        ))}
                      </span>
                    )}
                    {e.type === 'TRADE' && e.sides ? (
                      <div className="grid min-w-0 gap-2 sm:col-span-2 sm:grid-cols-2">
                        {e.sides.map((s) => (
                          <div key={s.manager.manager_id} data-testid="trade-side" className="rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-white/5">
                            <div data-testid="trade-manager" className="flex min-w-0 items-baseline"><span className="mr-1.5 shrink-0 text-[11px] font-bold tracking-wider text-slate-400 dark:text-slate-500">玩家</span><b className="min-w-0 truncate text-slate-800 dark:text-slate-100" title={s.manager.nickname}>{s.manager.nickname}</b></div>
                            <div className="mt-1.5 flex gap-1.5">
                              <span className="mt-0.5 shrink-0 text-[11px] font-bold tracking-wider text-slate-400 dark:text-slate-500">得到球員</span>
                              <div className="min-w-0 space-y-0.5">{s.players.map((p) => <div key={p.id} data-testid="trade-player"><PlayerTag p={p} /></div>)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <>
                        <div data-testid="tx-manager-cell" className="flex min-w-0 items-baseline text-sm"><span className={`${LABEL} shrink-0`}>玩家</span><span className="min-w-0 truncate font-bold text-slate-800 dark:text-slate-100" title={e.manager.nickname}>{e.manager.nickname}</span></div>
                        <div data-testid="tx-player-cell" className="flex min-w-0 flex-col gap-1.5 text-sm">
                          {e.items.map((i) => (
                            <div key={i.id} className="flex min-h-[1.5rem] min-w-0 items-center"><span className={LABEL}>球員</span><PlayerTag p={i.player} /></div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {filtered.length > shown.length && (
        <div className="border-t border-slate-100 p-3 text-center dark:border-white/5">
          <button type="button" data-testid="tx-more" onClick={() => setLimit((n) => n + PAGE)} className="rounded-xl border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10">顯示更多（還有 {filtered.length - shown.length} 則）</button>
        </div>
      )}
    </Panel>
  )
}
