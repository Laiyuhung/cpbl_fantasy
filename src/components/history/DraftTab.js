'use client'
import { useEffect, useMemo, useState } from 'react'
import { optionLabel } from '@/components/leagueForm/labels'
import { draftOrderBadge } from '@/lib/shared/draftSequence'
import { Empty, Loading, Panel, fmtDay } from './ui'
import { errMsg } from '@/lib/client/clientError'
import { getHistoryDraft } from '@/lib/client/api/standings'

// 選秀結果：依順位（一輪一輪看）或依玩家（每個人選了誰）。
export default function DraftTab({ leagueId, data }) {
  const [state, setState] = useState({ loading: true, error: '', picks: [], draft: null })
  const [view, setView] = useState('order')

  useEffect(() => {
    let cancelled = false
    getHistoryDraft(leagueId).then((j) => {
      if (!cancelled) setState({ loading: false, error: '', picks: j.picks, draft: j.draft })
    }).catch((e) => !cancelled && setState({ loading: false, error: errMsg(e), picks: [], draft: null }))
    return () => { cancelled = true }
  }, [leagueId])

  const rounds = useMemo(() => {
    const m = new Map()
    for (const p of state.picks) { if (!m.has(p.round)) m.set(p.round, []); m.get(p.round).push(p) }
    return [...m.entries()].sort((a, b) => a[0] - b[0])
  }, [state.picks])
  const byManager = useMemo(() => {
    const m = new Map()
    for (const p of state.picks) { const k = p.manager.manager_id; if (!m.has(k)) m.set(k, { manager: p.manager, picks: [] }); m.get(k).picks.push(p) }
    return [...m.values()]
  }, [state.picks])

  if (state.loading) return <Loading />
  if (state.error) return <Empty title="無法顯示選秀結果" text={state.error} />
  if (!state.picks.length) return <Empty title="這個聯盟沒有選秀紀錄" />
  const autoCount = state.picks.filter((p) => p.auto).length
  const info = [
    state.draft?.draft_type && optionLabel('Draft Type', state.draft.draft_type),
    state.draft?.draft_type && draftOrderBadge(state.draft.draft_order_type),
    state.draft?.live_draft_time && fmtDay(state.draft.live_draft_time),
    `共 ${state.picks.length} 順位・${rounds.length} 輪`,
    autoCount ? `${autoCount} 個自動選秀` : null,
  ].filter(Boolean).join('・')
  const tab = (key, label) => (
    <button type="button" data-testid={`draft-view-${key}`} onClick={() => setView(key)} className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${view === key ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'}`}>{label}</button>
  )
  const Player = ({ p }) => <span><b className="text-slate-900 dark:text-white">{p.player.name}</b>{p.player.team && <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">{p.player.team}</span>}{p.auto && <span className="ml-1.5 rounded bg-slate-200 px-1 py-0.5 text-[10px] font-bold text-slate-500 dark:bg-white/10 dark:text-slate-400">自動</span>}</span>

  return (
    <Panel title="選秀結果" description={info} testid="draft-panel" right={<div className="flex gap-2">{tab('order', '依順位')}{tab('manager', '依玩家')}</div>}>
      {view === 'order' ? (
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {rounds.map(([round, picks]) => (
            <div key={round}>
              <div className="bg-slate-50 px-4 py-1.5 text-xs font-black tracking-wider text-slate-500 dark:bg-white/5 dark:text-slate-400 sm:px-6">第 {round} 輪</div>
              <ul>
                {picks.map((p) => (
                  <li key={p.pick} data-testid="draft-pick" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm sm:px-6">
                    <span className="w-12 shrink-0 font-mono text-xs text-slate-400">#{p.pick}</span>
                    <span className="w-28 shrink-0 truncate font-bold text-slate-700 dark:text-slate-200">{p.manager.nickname}</span>
                    <Player p={p} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
          {byManager.map(({ manager, picks }) => (
            <div key={manager.manager_id} data-testid="draft-manager" className={`rounded-xl border p-3 ${manager.manager_id === data.me.manager_id ? 'border-cyan-400/50 bg-cyan-500/5' : 'border-slate-200 dark:border-white/10'}`}>
              <div className="mb-2 flex items-baseline gap-1.5 text-sm font-black text-slate-900 dark:text-white"><span className="min-w-0 truncate" title={manager.nickname}>{manager.nickname}</span> <span className="shrink-0 text-xs font-normal text-slate-500">{picks.length} 位</span></div>
              <ol className="space-y-1 text-sm">
                {picks.map((p) => <li key={p.pick} className="flex gap-2"><span className="w-12 shrink-0 font-mono text-xs text-slate-400">R{p.round}#{p.pick}</span><Player p={p} /></li>)}
              </ol>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
