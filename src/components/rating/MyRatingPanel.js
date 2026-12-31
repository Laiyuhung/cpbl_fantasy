'use client'

import { useEffect, useState } from 'react'
import { SectionHeading, SURFACE } from '@/components/overview/shared'
import TierBadge from '@/components/rating/TierBadge'
import { getMyRating } from '@/lib/client/api/rating'
import { errMsg } from '@/lib/client/clientError'
import { deltaDisplay, DELTA_TONE_CLASSES } from '@/lib/shared/ratingTiers'

// 個人積分（#484 PR 8）：積分曲線與最近幾個結算日的變動。資料來自 GET /api/ratings/me（只有自己的）。
// 曲線每個結算日一點；顏色之外用文字說明起訖與高低點，圖本身是 role="img"，下方的「最近變動」就是同樣資料的文字版。

const RESULT_TEXT = { win: '勝', loss: '負', tie: '和' }
const W = 320
const H = 120
const PAD = { l: 8, r: 8, t: 10, b: 10 }

function Delta({ value }) {
  const d = deltaDisplay(value)
  return <span className={`shrink-0 whitespace-nowrap font-bold tabular-nums ${DELTA_TONE_CLASSES[d.tone]}`}>{d.arrow ? `${d.arrow} ${d.text}` : d.text}</span>
}

/** 曲線：start 是第一個結算日前的分數，之後每個結算日一點 */
export function Curve({ start, points }) {
  const values = [start, ...points.map((p) => p.rating)]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, 10) // 變動很小時不要把一兩分的差距放大成劇烈起伏
  const x = (i) => PAD.l + (values.length === 1 ? 0 : (i / (values.length - 1)) * (W - PAD.l - PAD.r))
  const y = (v) => PAD.t + (1 - (v - min) / span) * (H - PAD.t - PAD.b)
  const path = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const lastIdx = values.length - 1
  const label = `積分曲線：從 ${start.toFixed(1)} 分到 ${values[lastIdx].toFixed(1)} 分，共 ${points.length} 個結算日，最高 ${max.toFixed(1)}、最低 ${min.toFixed(1)}`
  return (
    <figure className="m-0">
      <svg data-testid="my-curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full h-28 sm:h-32 text-cyan-700 dark:text-cyan-300">
        <line x1={PAD.l} x2={W - PAD.r} y1={y(500)} y2={y(500)} className="stroke-slate-300 dark:stroke-slate-700" strokeDasharray="3 3" style={{ display: 500 >= min && 500 <= max ? 'inline' : 'none' }} />
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === lastIdx ? 3.5 : 2} fill="currentColor" />)}
      </svg>
      <figcaption className="mt-1 flex justify-between text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
        <span>起點 {start.toFixed(1)}</span>
        <span>最高 {max.toFixed(1)} · 最低 {min.toFixed(1)}</span>
        <span>目前 {values[lastIdx].toFixed(1)}</span>
      </figcaption>
    </figure>
  )
}

function DayRow({ day }) {
  return (
    <li data-testid="my-day" className="px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">{day.date}</span>
        <Delta value={day.change} />
      </div>
      <ul className="mt-1 space-y-0.5">
        {day.games.map((g) => (
          <li key={`${g.matchupId}`} className="flex items-baseline justify-between gap-3 text-sm text-slate-700 dark:text-slate-300">
            <span className="min-w-0 truncate">
              <span className="font-bold">{RESULT_TEXT[g.result]}</span> vs {g.opponent}
              <span className="text-slate-600 dark:text-slate-400">（{g.leagueName}・第 {g.weekNumber} 週{g.playoff ? '・季後賽' : ''}）</span>
            </span>
            <Delta value={g.delta} />
          </li>
        ))}
        {day.pull !== 0 && (
          <li className="flex items-baseline justify-between gap-3 text-sm text-slate-600 dark:text-slate-400">
            <span>實力分拉回</span>
            <Delta value={day.pull} />
          </li>
        )}
      </ul>
    </li>
  )
}

export default function MyRatingPanel() {
  const [state, setState] = useState({ loading: true, error: '', data: null })
  useEffect(() => {
    const ctrl = new AbortController()
    getMyRating({ signal: ctrl.signal })
      .then((data) => setState({ loading: false, error: '', data }))
      .catch((e) => { if (e?.name !== 'AbortError') setState({ loading: false, error: errMsg(e, '讀取個人積分失敗'), data: null }) })
    return () => ctrl.abort()
  }, [])

  const { loading, error, data } = state
  return (
    <section data-testid="my-rating" className="space-y-3">
      <SectionHeading>我的積分紀錄</SectionHeading>
      {loading && <div data-testid="my-skeleton" className={`${SURFACE} h-40 animate-pulse`} />}
      {error && <div role="alert" data-testid="my-error" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">{error}</div>}
      {data && !data.hasData && (
        <div data-testid="my-empty" className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 px-5 py-6 text-center text-sm text-slate-700 dark:text-slate-300">
          還沒有已結算的對戰。對戰結束隔天會結算，之後這裡會出現你的積分曲線與每次的變動。
        </div>
      )}
      {data?.hasData && (
        <>
          <div className={`${SURFACE} p-4 sm:p-5`}>
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <TierBadge tier={data.me.tier} games={data.me.games} size="md" />
              <span data-testid="my-rating-value" className="text-2xl font-black tabular-nums text-slate-900 dark:text-white">{data.me.rating.toFixed(2)}</span>
              <span className="text-sm text-slate-600 dark:text-slate-400">已完成 {data.me.games} 場</span>
            </div>
            <Curve start={data.start} points={data.curve} />
          </div>
          <div className={`${SURFACE} overflow-hidden`}>
            <div className="border-b border-slate-100 dark:border-slate-800 px-3 py-2 text-xs font-bold tracking-wider text-slate-600 dark:text-slate-400">最近變動</div>
            <ul data-testid="my-recent" className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.recent.map((d) => <DayRow key={d.date} day={d} />)}
            </ul>
          </div>
        </>
      )}
    </section>
  )
}
