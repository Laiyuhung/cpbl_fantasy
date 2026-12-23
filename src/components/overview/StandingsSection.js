'use client'

import { Fragment, useState } from 'react'
import { createPortal } from 'react-dom'
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import PlayerLink from '@/components/PlayerLink';
import { formatStatDisplayValue } from '@/lib/shared/statDisplayFormat'
import { standingsTieText } from '@/lib/shared/tieNoteText'
import { SURFACE, SectionHeading, TeamAvatar, RankBadge, StreakChip, LoadingBlock, EmptyState } from './shared'

function tieBreakFirstStep(scoringType) {
  if (scoringType === 'Head-to-Head Fantasy Points') {
    return '比較例行賽的雙方對戰戰績（勝／敗）。若仍同分，比較雙方對戰中累積的 fantasy 總積分。'
  }
  if (scoringType === 'Head-to-Head One Win') {
    return '比較例行賽的雙方對戰戰績（勝／敗）。若仍同分，比較雙方對戰中累積的比分總和（例如 8:6 加 2:5 → 總和 10:11，總和較高者勝）。'
  }
  return '比較例行賽雙方對戰的比分（類別勝場總數）。'
}

function TieBreakModal({ scoringType, onClose }) {
  const steps = [
    tieBreakFirstStep(scoringType),
    '若仍同分，比較上一週的淨分（自己的分數減對手的分數）。',
    '若仍同分，以隨機抽籤決定。',
  ]
  return createPortal(
    <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl border shadow-2xl p-6 bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-700" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-3">
          <h3 className="text-lg font-black text-slate-900 dark:text-white">同分排名規則</h3>
          <button onClick={onClose} aria-label="關閉" className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">兩隊以上戰績相同時，依序用下列方式決定名次：</p>
        <ol className="space-y-3">
          {steps.map((text, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span className="shrink-0 w-6 h-6 rounded-full bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-xs font-black flex items-center justify-center">{i + 1}</span>
              <span className="text-slate-700 dark:text-slate-300 leading-relaxed">{text}</span>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex justify-end">
          <button onClick={onClose} className="px-5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold transition-colors">知道了</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// 已確定晉級季後賽的標記（x）：只看結算戰績，即時戰績不顯示
function ClinchMark() {
  return (
    <span
      title="已確定晉級季後賽"
      aria-label="已確定晉級季後賽"
      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-black leading-none bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    >x</span>
  )
}

export default function StandingsSection({
  standings, liveStandings, loading, liveLoading, liveMode, onToggleLive,
  getGamesBehindValue, formatWeeklyAdds, members, myManagerId, scoringType,
}) {
  const [showRules, setShowRules] = useState(false)
  const [expanded, setExpanded] = useState(null) // 手機版展開哪一隊的細項
  const rows = liveMode ? liveStandings : standings
  const isLoading = liveMode ? liveLoading : loading
  const ownerName = (managerId) => members.find((m) => m.manager_id === managerId)?.managers?.name || ''
  const streakOf = (team) => standings.find((s) => s.manager_id === team.manager_id)?.streak || team.streak
  const gbOf = (team) => {
    const value = getGamesBehindValue(team)
    return value === 'LEADER' ? '—' : value
  }
  const isMe = (team) => String(team.manager_id) === String(myManagerId)
  // 同分時誰前誰後的原因（伺服器依目前顯示的是正式或即時戰績算好，掛在排在前面那一隊）
  const nickOf = (id) => rows.find((t) => t.manager_id === id)?.nickname || ownerName(id) || ''
  const tieTextOf = (team) => (team.tie_note ? standingsTieText(team.tie_note, nickOf(team.tie_note.next)) : '')
  const showClinch = !liveMode
  const hasClinched = showClinch && rows.some((t) => t.clinched_playoffs)

  const headCls = 'px-4 py-3 text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400 whitespace-nowrap'

  return (
    <section>
      <SectionHeading
        accent="bg-sky-500"
        aside={
          <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:gap-2">
            <button
              onClick={onToggleLive}
              title={liveMode ? '即時戰績：用目前進行中的對戰比分計算' : '正式戰績：只計入已結束的週次'}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-xs font-bold border transition-all ${liveMode
                ? 'bg-red-500/10 text-red-600 border-red-500/40 dark:text-red-300'
                : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-50 dark:bg-slate-800/60 dark:text-slate-400 dark:border-slate-700 dark:hover:bg-slate-800'}`}
            >
              <span className={`w-2 h-2 rounded-full ${liveMode ? 'bg-red-500 animate-pulse' : 'bg-slate-400'}`}></span>
              即時
            </button>
            <button
              onClick={() => setShowRules(true)}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-xs font-bold border transition-all bg-white text-slate-500 border-slate-300 hover:text-cyan-700 hover:border-cyan-500/50 dark:bg-slate-800/60 dark:text-slate-400 dark:border-slate-700 dark:hover:text-cyan-300"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              同分規則
            </button>
            <span className="flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs font-bold text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">計分方式<ScoringTypeInfo type={scoringType} /></span>
          </div>
        }
      >
        戰績排行
      </SectionHeading>

      {showRules && <TieBreakModal scoringType={scoringType} onClose={() => setShowRules(false)} />}

      {isLoading ? (
        <LoadingBlock label="載入戰績中…" height="h-48" />
      ) : rows.length === 0 ? (
        <EmptyState icon="📊" title="還沒有戰績" description="完成第一週對戰後就會出現排名。" />
      ) : (
        <div className={`${SURFACE} overflow-hidden`}>
          {/* 桌面：表格 */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-left">
                  <th className={headCls}>名次</th>
                  <th className={headCls}>球隊</th>
                  <th className={`${headCls} text-center`}>戰績<span className="block text-[10px] font-semibold opacity-70">(W-L-T)</span></th>
                  <th className={`${headCls} text-center`}>勝率</th>
                  <th className={`${headCls} text-center`}>連勝 / 連敗</th>
                  <th className={`${headCls} text-center`}>勝差</th>
                  <th className={`${headCls} text-center`}>本週 Add 次數</th>
                  <th className={`${headCls} text-center`}>Waiver 順位</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((team) => (
                  <Fragment key={team.manager_id}>
                  <tr className={`transition-colors ${isMe(team) ? 'bg-cyan-50/80 dark:bg-cyan-500/10' : 'hover:bg-slate-50 dark:hover:bg-white/5'}`}>
                    <td className="px-4 py-3"><RankBadge rank={team.rank} /></td>
                    <td className="px-4 py-3 max-w-[18rem] lg:max-w-[22rem]">
                      <div className="flex items-center gap-3">
                        <span className="shrink-0"><TeamAvatar name={team.nickname} highlight={isMe(team)} /></span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                            <PlayerLink managerId={team.manager_id} name={ownerName(team.manager_id) || team.nickname} className="font-bold">{team.nickname}</PlayerLink>
                            {isMe(team) && <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">我</span>}
                            {showClinch && team.clinched_playoffs && <ClinchMark />}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{ownerName(team.manager_id)}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center font-mono font-semibold whitespace-nowrap text-slate-800 dark:text-slate-200">{team.record_display}</td>
                    <td className="px-4 py-3 text-center font-mono text-slate-600 dark:text-slate-300">{formatStatDisplayValue(team.win_pct, 'WIN%')}</td>
                    <td className="px-4 py-3 text-center"><StreakChip streak={streakOf(team)} /></td>
                    <td className="px-4 py-3 text-center font-mono text-slate-600 dark:text-slate-300">{gbOf(team)}</td>
                    <td className="px-4 py-3 text-center font-mono text-slate-600 dark:text-slate-300">{formatWeeklyAdds(team.manager_id)}</td>
                    <td className="px-4 py-3 text-center font-mono text-slate-600 dark:text-slate-300">{team.waiver_rank || '—'}</td>
                  </tr>
                  {tieTextOf(team) && (
                    <tr data-testid="tie-note-row" className={`!border-t-0 ${isMe(team) ? 'bg-cyan-50/80 dark:bg-cyan-500/10' : ''}`}>
                      <td />
                      <td colSpan={7} className="px-4 pb-2.5 -mt-1">
                        <div data-testid="tie-note" className="inline-flex items-start gap-1.5 text-[11px] font-semibold leading-snug text-amber-700 dark:text-amber-300">
                          <span aria-hidden="true">↳</span><span>{tieTextOf(team)}</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機：精簡列（名次／隊名／戰績＋連勝），點一下展開勝率、勝差、本週 Add、Waiver 順位 */}
          <ul className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((team) => {
              const open = expanded === team.manager_id
              const owner = ownerName(team.manager_id)
              const detail = [
                ['勝率', formatStatDisplayValue(team.win_pct, 'WIN%')],
                ['勝差', gbOf(team)],
                ['本週 Add', formatWeeklyAdds(team.manager_id)],
                ['Waiver', team.waiver_rank || '—'],
              ]
              return (
                <li key={team.manager_id} className={isMe(team) ? 'bg-cyan-50/80 dark:bg-cyan-500/10' : ''}>
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={open}
                    data-testid="standing-row"
                    onClick={() => setExpanded(open ? null : team.manager_id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(open ? null : team.manager_id) } }}
                    className="flex cursor-pointer items-center gap-3 px-3 py-3 active:bg-slate-50 dark:active:bg-white/5"
                  >
                    <RankBadge rank={team.rank} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-bold text-slate-900 dark:text-white" onClick={(e) => e.stopPropagation()}>
                          <PlayerLink managerId={team.manager_id} name={owner || team.nickname} className="font-bold">{team.nickname}</PlayerLink>
                        </span>
                        {isMe(team) && <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-700 dark:text-cyan-300">我</span>}
                        {showClinch && team.clinched_playoffs && <ClinchMark />}
                      </div>
                      {owner && owner !== team.nickname && <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{owner}</div>}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="whitespace-nowrap font-mono text-sm font-bold text-slate-800 dark:text-slate-100">{team.record_display}</div>
                      <div className="mt-0.5 flex justify-end"><StreakChip streak={streakOf(team)} /></div>
                    </div>
                    <svg className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                  </div>
                  {tieTextOf(team) && (
                    <div data-testid="tie-note" className="flex items-start gap-1.5 px-3 pb-2.5 pl-[3.25rem] text-[11px] font-semibold leading-snug text-amber-700 dark:text-amber-300">
                      <span aria-hidden="true">↳</span><span>{tieTextOf(team)}</span>
                    </div>
                  )}
                  {open && (
                    <dl data-testid="standing-detail" className="grid grid-cols-4 gap-1 px-3 pb-3 pl-[3.25rem] text-center">
                      {detail.map(([label, value]) => (
                        <div key={label} className="rounded-lg bg-slate-100 px-1 py-1.5 dark:bg-white/5">
                          <dt className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">{label}</dt>
                          <dd className="mt-0.5 font-mono text-xs font-bold text-slate-800 dark:text-slate-100">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              )
            })}
          </ul>
          {hasClinched && (
            <p data-testid="clinch-legend" className="border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <span className="mr-1.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-black text-emerald-700 dark:text-emerald-300">x</span>
              已確定晉級季後賽（只依結算戰績計算，不含進行中的對戰）
            </p>
          )}
        </div>
      )}
    </section>
  )
}
