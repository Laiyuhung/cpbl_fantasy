'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import PlayoffStageChip, { stageLabelMap } from './PlayoffStageChip'
import { SURFACE, SectionHeading, TeamAvatar, LoadingBlock, EmptyState, getWeekTypeMeta, formatWeekRange } from './shared'

const chevron = (d) => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" d={d} />
  </svg>
)

// 週次選擇：上一週／下一週 + 下拉清單
function WeekSelector({ scheduleData, currentWeek, onSelectWeek, disabled, weekDetails }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const maxWeek = scheduleData.length ? scheduleData[scheduleData.length - 1].week_number : 1

  useEffect(() => {
    const onClickOutside = (event) => { if (ref.current && !ref.current.contains(event.target)) setOpen(false) }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  const step = (delta) => {
    const next = Math.min(maxWeek, Math.max(1, currentWeek + delta))
    if (next !== currentWeek) onSelectWeek(next)
  }
  const arrowCls = 'w-9 h-9 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white disabled:opacity-30 disabled:hover:bg-transparent transition-colors'

  return (
    <div ref={ref} className={`relative flex items-center gap-1 p-1 rounded-xl border ${'bg-white border-slate-200 dark:bg-slate-900/70 dark:border-slate-800'}`}>
      <button onClick={() => step(-1)} disabled={currentWeek <= 1 || disabled} className={arrowCls} aria-label="上一週">{chevron('M15 19l-7-7 7-7')}</button>
      <button onClick={() => setOpen(!open)} className="min-w-[140px] sm:min-w-[170px] px-3 py-1 rounded-lg text-center hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
        <div className="text-sm font-black text-slate-900 dark:text-white">第 {currentWeek} 週</div>
        {weekDetails && <div className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-300">{formatWeekRange(weekDetails)}</div>}
      </button>
      <button onClick={() => step(1)} disabled={currentWeek >= maxWeek || disabled} className={arrowCls} aria-label="下一週">{chevron('M9 5l7 7-7 7')}</button>

      {open && (
        <div className="absolute top-full right-0 mt-2 w-[290px] max-w-[88vw] z-50 rounded-2xl border shadow-2xl overflow-hidden bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-700">
          <div className="max-h-[360px] overflow-y-auto p-2 space-y-1">
            {scheduleData.map((week) => {
              const meta = getWeekTypeMeta(week.week_type)
              const active = week.week_number === currentWeek
              return (
                <button
                  key={week.week_number}
                  onClick={() => { onSelectWeek(week.week_number); setOpen(false) }}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-colors ${active
                    ? 'bg-cyan-500/10 ring-1 ring-cyan-500/40'
                    : 'hover:bg-slate-50 dark:hover:bg-white/5'}`}
                >
                  <span>
                    <span className={`block text-sm font-black ${active ? 'text-cyan-700 dark:text-cyan-300' : 'text-slate-800 dark:text-slate-200'}`}>第 {week.week_number} 週</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">{formatWeekRange(week)}</span>
                  </span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${meta.cls}`}>{meta.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function TeamRow({ name, rank, record, score, result, isMe }) {
  // result: 'win' | 'lose' | 'tie' | 'pending'
  const scoreTone = result === 'win'
    ? 'text-slate-900 dark:text-white'
    : result === 'lose'
      ? 'text-slate-400 dark:text-slate-600'
      : 'text-slate-900 dark:text-white'
  return (
    <div className={`relative flex items-center gap-3 px-3 sm:px-4 py-3 ${result === 'win' ? 'bg-emerald-50/70 dark:bg-emerald-500/5' : ''}`}>
      {result === 'win' && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-full bg-emerald-500"></span>}
      <TeamAvatar name={name} highlight={isMe} />
      <div className="min-w-0 flex-1">
        <div className={`truncate text-sm sm:text-base font-bold ${result === 'lose' ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
          {name}
          {isMe && <span className="ml-1.5 align-middle text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">我</span>}
          {result === 'win' && <span className="ml-1.5 align-middle text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">勝</span>}
        </div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
          <span className="font-mono">{record || '0-0-0'}</span>
          {rank ? <span className="ml-2">第 {rank} 名</span> : null}
        </div>
      </div>
      <span className={`shrink-0 text-2xl sm:text-3xl font-black tabular-nums ${scoreTone}`}>{score}</span>
    </div>
  )
}

function MatchupCard({ matchup, members, standings, weekDetails, todayDate, myManagerId, href, stageLabel }) {
  const find = (id) => members.find((m) => m.manager_id === id)
  const standingOf = (id) => standings.find((s) => s.manager_id === id)
  const a = find(matchup.manager_id_a)
  const b = find(matchup.manager_id_b)
  const isBye = !matchup.manager_id_b
  const scoreA = matchup.score_a !== null ? parseFloat(matchup.score_a) : 0
  const scoreB = matchup.score_b !== null ? parseFloat(matchup.score_b) : 0

  const isFinal = Boolean(weekDetails?.week_end && todayDate && todayDate > weekDetails.week_end)
  const isLive = !isFinal && Boolean(weekDetails && todayDate && todayDate >= weekDetails.week_start && todayDate <= weekDetails.week_end)
  const isMine = [matchup.manager_id_a, matchup.manager_id_b].some((id) => id && String(id) === String(myManagerId))

  const resultFor = (mine, theirs) => {
    if (!isFinal || isBye) return 'pending'
    if (mine > theirs) return 'win'
    if (mine < theirs) return 'lose'
    return 'tie'
  }
  const sa = standingOf(matchup.manager_id_a)
  const sb = standingOf(matchup.manager_id_b)

  const statusChip = isFinal
    ? { text: '已結束', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300' }
    : isLive
      ? { text: '進行中', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' }
      : { text: '尚未開始', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' }

  return (
    <Link href={href} prefetch={false} aria-label="查看這場對戰的詳細數據" className={`${SURFACE} group block overflow-hidden transition-colors hover:border-cyan-500/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-500 ${isMine ? 'ring-2 ring-cyan-500/50 border-cyan-500/50 dark:border-cyan-500/50' : ''}`}>
      <div className="flex items-center justify-between px-3 sm:px-4 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={`inline-flex shrink-0 items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold ${statusChip.cls}`}>
            {isLive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>}
            {statusChip.text}
          </span>
          <PlayoffStageChip label={stageLabel} />
        </span>
        <span className="flex items-center gap-2 text-[11px] font-bold">
          {isFinal && !isBye && scoreA === scoreB && <span className="text-cyan-600 dark:text-cyan-300">平手</span>}
          {isMine && <span className="text-cyan-600 dark:text-cyan-300">我的對戰</span>}
        </span>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        <TeamRow
          name={a?.nickname || '未知隊伍'}
          rank={sa?.rank}
          record={sa?.record_display}
          score={scoreA}
          result={resultFor(scoreA, scoreB)}
          isMe={String(matchup.manager_id_a) === String(myManagerId)}
        />
        {isBye ? (
          <div className="px-4 py-3 text-sm text-slate-500 dark:text-slate-400">本週輪空（自動獲勝）</div>
        ) : (
          <TeamRow
            name={b?.nickname || '未知隊伍'}
            rank={sb?.rank}
            record={sb?.record_display}
            score={scoreB}
            result={resultFor(scoreB, scoreA)}
            isMe={String(matchup.manager_id_b) === String(myManagerId)}
          />
        )}
      </div>
      <div className="flex items-center justify-end gap-1 border-t border-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-400 transition-colors group-hover:text-cyan-600 dark:border-slate-800 dark:group-hover:text-cyan-300 sm:px-4">
        查看詳細對戰數據
        <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
      </div>
    </Link>
  )
}

export default function MatchupSection({
  leagueId, scheduleData, currentWeek, weekDetails, onSelectWeek,
  matchups, loading, members, standings, todayDate, myManagerId, playoffPlan,
}) {
  const weekMeta = weekDetails ? getWeekTypeMeta(weekDetails.week_type) : null
  const stageLabels = weekDetails?.week_type === 'playoffs' ? stageLabelMap(playoffPlan) : {}
  // 我的對戰排最前面
  const sorted = [...matchups].sort((x, y) => {
    const mine = (m) => [m.manager_id_a, m.manager_id_b].some((id) => id && String(id) === String(myManagerId)) ? 0 : 1
    return mine(x) - mine(y)
  })

  return (
    <section>
      <SectionHeading
        accent="bg-cyan-500"
        aside={
          <WeekSelector
            scheduleData={scheduleData}
            currentWeek={currentWeek}
            weekDetails={weekDetails}
            onSelectWeek={onSelectWeek}
            disabled={loading}
          />
        }
      >
        本週對戰
        {weekMeta && <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${weekMeta.cls}`}>{weekMeta.label}</span>}
      </SectionHeading>

      {loading ? (
        <LoadingBlock label="載入對戰中…" height="h-48" />
      ) : sorted.length === 0 ? (
        <EmptyState title="這一週還沒有對戰" description={weekDetails?.week_type === 'playoffs' ? '季後賽對戰會在例行賽結束、種子確定後自動產生（下方對戰圖是預排賽程）。' : '對戰表會在選秀完成後自動產生。'} />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {sorted.map((matchup) => (
            <MatchupCard
              key={matchup.id}
              matchup={matchup}
              members={members}
              standings={standings}
              weekDetails={weekDetails}
              todayDate={todayDate}
              myManagerId={myManagerId}
              stageLabel={stageLabels[String(matchup.id)]}
              href={`/league/${leagueId}/matchups?week=${currentWeek}&m=${matchup.manager_id_a}`}
            />
          ))}
        </div>
      )}
    </section>
  )
}
