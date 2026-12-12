'use client'
import Dropdown from '@/components/Dropdown'
import { useEffect, useMemo, useState } from 'react'
import { translateWeekLabel, formatWeekRange, getWeekTypeMeta } from '@/components/overview/shared'
import { Empty, Loading, Panel, LOSE_CLASS, WIN_CLASS, categoryAbbr, formatCategoryValue, managerLabel } from './ui'
import { errMsg } from '@/lib/client/clientError'

// 每週對戰：每場的比分，點開看各類別兩隊的數值與誰贏（已封存的固定資料，不再即時計算）。
export default function MatchupsTab({ leagueId, data }) {
  const [all, setAll] = useState(null)
  const [week, setWeek] = useState(null)
  const [weekData, setWeekData] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState({})
  const memberBy = useMemo(() => Object.fromEntries(data.members.map((m) => [m.manager_id, m])), [data.members])
  const settings = data.league.settings
  const isFp = settings.scoring_type === 'Head-to-Head Fantasy Points'
  const minIp = Number(settings.min_innings_pitched_per_week || 0)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/history/${leagueId}/matchups`).then((r) => r.json()).then((j) => {
      if (cancelled) return
      if (!j.success) return setError(j.error || '讀取對戰失敗')
      setAll(j.matchups)
      const weeks = [...new Set(j.matchups.map((m) => m.week_number))].sort((a, b) => a - b)
      // 預設看我最後一場有對戰的那週；不是成員就看最後一週
      const mine = j.matchups.filter((m) => m.manager_id_a === data.me.manager_id || m.manager_id_b === data.me.manager_id).map((m) => m.week_number)
      setWeek((cur) => cur ?? (mine.length ? Math.max(...mine) : weeks[weeks.length - 1] ?? null))
    }).catch((e) => !cancelled && setError(errMsg(e)))
    return () => { cancelled = true }
  }, [leagueId, data.me.manager_id])

  useEffect(() => {
    if (week === null) return
    let cancelled = false
    setWeekData(null)
    fetch(`/api/history/${leagueId}/matchups?week=${week}`).then((r) => r.json()).then((j) => {
      if (cancelled) return
      if (!j.success) return setError(j.error || '讀取對戰失敗')
      setWeekData(j)
      // 預設展開我的對戰（沒有就展開第一場）
      const mineId = j.matchups.find((m) => m.manager_id_a === data.me.manager_id || m.manager_id_b === data.me.manager_id)?.id || j.matchups[0]?.id
      setOpen(mineId ? { [mineId]: true } : {})
    }).catch((e) => !cancelled && setError(errMsg(e)))
    return () => { cancelled = true }
  }, [leagueId, week, data.me.manager_id])

  if (error) return <Empty title="無法顯示對戰" text={error} />
  if (!all) return <Loading />
  const weeks = [...new Set(all.map((m) => m.week_number))].sort((a, b) => a - b)
  if (!weeks.length) return <Empty title="這個聯盟沒有對戰資料" />
  const schedByWeek = Object.fromEntries(data.schedule.map((s) => [s.week_number, s]))
  const idx = weeks.indexOf(week)
  const sched = schedByWeek[week]
  const typeMeta = getWeekTypeMeta(sched?.week_type)

  return (
    <div className="space-y-4">
      <Panel
        title={`${translateWeekLabel(sched?.week_label) || `第 ${week} 週`}`}
        description={sched ? formatWeekRange(sched) : null}
        right={
          <div className="flex items-center gap-2">
            <span className={`rounded-md px-2 py-0.5 text-xs font-black ${typeMeta.cls}`}>{typeMeta.label}</span>
            <button type="button" data-testid="week-prev" disabled={idx <= 0} onClick={() => setWeek(weeks[idx - 1])} className="h-9 w-9 rounded-full border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-30 dark:border-white/15 dark:text-white dark:hover:bg-white/10" aria-label="上一週">‹</button>
            <Dropdown data-testid="week-select" value={week ?? ''} onChange={(e) => setWeek(Number(e.target.value))} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800 dark:border-white/15 dark:bg-slate-800 dark:text-white">
              {weeks.map((w) => <option key={w} value={w}>{translateWeekLabel(schedByWeek[w]?.week_label) || `第 ${w} 週`}</option>)}
            </Dropdown>
            <button type="button" data-testid="week-next" disabled={idx >= weeks.length - 1} onClick={() => setWeek(weeks[idx + 1])} className="h-9 w-9 rounded-full border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-30 dark:border-white/15 dark:text-white dark:hover:bg-white/10" aria-label="下一週">›</button>
          </div>
        }
      >
        {!weekData ? <div className="p-6"><Loading /></div> : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {weekData.matchups.map((m) => {
              const a = memberBy[m.manager_id_a], b = memberBy[m.manager_id_b]
              const sa = Number(m.score_a), sb = Number(m.score_b)
              const isMine = [m.manager_id_a, m.manager_id_b].includes(data.me.manager_id)
              const expanded = !!open[m.id]
              const cats = m.categories || []
              const underA = cats.some((c) => c.under_ip_a), underB = cats.some((c) => c.under_ip_b)
              return (
                <li key={m.id} data-testid="matchup" className={isMine ? 'bg-cyan-500/5' : ''}>
                  <button type="button" onClick={() => setOpen((o) => ({ ...o, [m.id]: !o[m.id] }))} className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-white/5 sm:gap-4 sm:px-6" aria-expanded={expanded}>
                    <div className={`min-w-0 truncate text-right text-sm font-bold sm:text-base ${m.winner_manager_id === m.manager_id_a ? 'text-cyan-700 dark:text-cyan-300' : 'text-slate-800 dark:text-slate-100'}`}>{managerLabel(a)}</div>
                    <div className="flex items-center gap-2 font-mono text-xl font-black tabular-nums sm:gap-3 sm:text-2xl">
                      <span className={sa > sb ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-900 dark:text-white'}>{m.score_a}</span>
                      <span className="text-xs font-bold text-slate-400">VS</span>
                      <span className={sb > sa ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-900 dark:text-white'}>{m.score_b}</span>
                    </div>
                    <div className={`min-w-0 truncate text-left text-sm font-bold sm:text-base ${m.winner_manager_id === m.manager_id_b ? 'text-cyan-700 dark:text-cyan-300' : 'text-slate-800 dark:text-slate-100'}`}>{managerLabel(b)}</div>
                  </button>
                  {expanded && (
                    <div data-testid="matchup-detail" className="border-t border-slate-100 bg-slate-50/60 dark:border-white/5 dark:bg-white/[0.02]">
                      {m.is_tie && <div className="px-4 pt-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400">和局</div>}
                      {!weekData.categories_available || !cats.length ? (
                        <p className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">{weekData.categories_available ? '這場對戰沒有各類別資料。' : '各類別的比分還沒封存（執行封存後才會顯示）。'}</p>
                      ) : (
                        <div className="px-3 py-3 sm:px-6">
                          {(underA || underB) && (
                            <div className="mb-2 rounded-lg bg-red-500/5 px-3 py-2 text-center text-xs text-red-600 dark:text-red-300">
                              {[underA && managerLabel(a), underB && managerLabel(b)].filter(Boolean).join('、')} 的投球局數未達 {minIp} 局，投球項目以落敗計算
                            </div>
                          )}
                          {['batter', 'pitcher'].map((type) => {
                            const rows = cats.filter((c) => c.category_type === type)
                            if (!rows.length) return null
                            return (
                              <div key={type} className="mb-2 last:mb-0">
                                <div className="bg-slate-100 py-1.5 text-center text-xs font-black tracking-[0.2em] text-slate-500 dark:bg-white/5 dark:text-slate-400">{type === 'batter' ? '打者' : '投手'}</div>
                                {rows.map((c) => (
                                  <div key={`${type}-${c.category_name}`} data-testid="category-row" data-result={c.result} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-slate-100 px-2 py-2 last:border-0 dark:border-white/5 sm:gap-4 sm:px-4">
                                    <div className="text-right font-mono text-base sm:text-lg"><span className={c.result === 'a' ? WIN_CLASS : LOSE_CLASS}>{formatCategoryValue(c, 'a')}</span>{isFp && <span className="ml-1 text-xs text-slate-400">({Number(c.points_a)})</span>}</div>
                                    <div className="min-w-[56px] text-center text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400 sm:min-w-[84px] sm:text-sm" title={c.category_name}>{categoryAbbr(c.category_name)}</div>
                                    <div className="text-left font-mono text-base sm:text-lg"><span className={c.result === 'b' ? WIN_CLASS : LOSE_CLASS}>{formatCategoryValue(c, 'b')}</span>{isFp && <span className="ml-1 text-xs text-slate-400">({Number(c.points_b)})</span>}</div>
                                  </div>
                                ))}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </div>
  )
}
