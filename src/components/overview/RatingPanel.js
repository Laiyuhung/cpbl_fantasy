'use client'

import { useCallback, useEffect, useState } from 'react'
import { SectionHeading, SURFACE } from './shared'
import TierBadge from '@/components/rating/TierBadge'
import { getLeagueRatings } from '@/lib/client/api/rating'
import { TIERS } from '@/lib/shared/rating'
import { tierRangeRows, deltaDisplay, DELTA_TONE_CLASSES } from '@/lib/shared/ratingTiers'

// 聯盟總覽的「玩家積分排行」（#484 PR 6）。資料來自 GET /api/league/[id]/ratings。
// 開季初榜單會很空（2027 賽季才開始結算），所以空狀態要講清楚怎麼來、怎麼算。
// 沒有權限（401／403／404）時整個區塊不顯示；其他錯誤顯示簡短訊息與重試。

// 版面依「區塊自己的寬度」切換（container query，@xl＝36rem）：總覽頁右側有欄位時主欄只有約 550px，用視窗寬度（sm:）會太擠。
const ROW_COLS = 'grid-cols-[2rem_minmax(0,1fr)_auto] @xl:grid-cols-[2.5rem_minmax(0,1fr)_8rem_4.5rem_3.5rem_4.5rem]'
const ROW_GRID = `grid items-center gap-x-3 gap-y-1 ${ROW_COLS}`

export function TierLegend() {
  const rows = tierRangeRows(TIERS)
  return (
    <details data-testid="rating-legend" className="group mt-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40">
      <summary className="cursor-pointer select-none list-none px-3.5 py-2.5 text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
        等級說明
        <span aria-hidden className="text-slate-400 transition-transform group-open:rotate-180">⌄</span>
      </summary>
      <div className="px-3.5 pb-3.5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
        <p>每位玩家從 500 分起算；每週對戰結算後，積分變動依對戰結果與對手而定；從一開始每個人就有積分與等級。</p>
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-2"><TierBadge tier={r.key} size="sm" /><span>{r.range}</span></li>
          ))}
        </ul>
        <p className="text-xs text-slate-600 dark:text-slate-400">分數段會依賽季開打後的實際分布微調；積分每天結算一次。</p>
      </div>
    </details>
  )
}

// 名次圓章：前三名沿用總覽其他地方的金銀銅色；第 4 名起用較深的灰字（共用的 RankBadge 灰字在淺灰底上對比只有 4.2:1，這裡要 ≥ 4.5）
const RANK_TONES = {
  1: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40',
  2: 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-400/20 dark:text-slate-200 dark:border-slate-400/40',
  3: 'bg-orange-100 text-orange-700 border-orange-300 dark:bg-orange-600/20 dark:text-orange-300 dark:border-orange-600/40',
}
const RANK_TONE_DEFAULT = 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700'
export function RankCell({ rank }) {
  return (
    <span data-testid="rating-rank" className={`shrink-0 inline-flex w-6 h-6 items-center justify-center rounded-full border text-[11px] font-bold tabular-nums ${RANK_TONES[rank] || RANK_TONE_DEFAULT}`}>
      {rank ?? '–'}
    </span>
  )
}

function Skeleton() {
  return (
    <div data-testid="rating-skeleton" className={`${SURFACE} divide-y divide-slate-100 dark:divide-slate-800 animate-pulse`}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-3">
          <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700" />
          <span className="h-4 flex-1 rounded bg-slate-200 dark:bg-slate-700" />
          <span className="h-4 w-16 rounded bg-slate-200 dark:bg-slate-700" />
        </div>
      ))}
    </div>
  )
}

function EmptyBoard() {
  return (
    <div data-testid="rating-empty" className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 px-5 py-8 text-center">
      <div className="mx-auto mb-3 flex w-12 h-12 items-center justify-center rounded-2xl bg-sky-500/10">
        <TierBadge tier="diamond" iconOnly size="sm" />
      </div>
      <p className="font-bold text-slate-700 dark:text-slate-200">還沒有積分排行</p>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">賽季開始後，每週對戰結算完成，這裡會顯示積分與等級。</p>
      <div className="mt-4 text-left"><TierLegend /></div>
    </div>
  )
}

function Row({ player, isMe }) {
  const delta = deltaDisplay(player.delta_last)
  const deltaText = delta.arrow ? `${delta.arrow} ${delta.text}` : delta.text
  return (
    <li
      data-testid="rating-row"
      data-manager-id={player.manager_id}
      data-me={isMe ? 'true' : 'false'}
      className={`${ROW_GRID} px-3 py-2.5 ${isMe ? 'bg-cyan-50 ring-1 ring-inset ring-cyan-500/50 dark:bg-cyan-500/10' : ''}`}
    >
      <RankCell rank={player.rank} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-bold text-slate-900 dark:text-white truncate">{player.nickname || '—'}</span>
          {isMe && <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-200">你</span>}
        </div>
        <div className="mt-1 @xl:hidden"><TierBadge tier={player.tier} games={player.games} size="sm" /></div>
      </div>
      <div className="hidden @xl:block"><TierBadge tier={player.tier} games={player.games} size="sm" /></div>
      <div className="text-right">
        <div data-testid="rating-value" className="font-black tabular-nums text-slate-900 dark:text-white">{player.rating.toFixed(2)}</div>
        <div className="@xl:hidden text-[11px] tabular-nums text-slate-600 dark:text-slate-400">{player.games} 場 · <span className={DELTA_TONE_CLASSES[delta.tone]}>{deltaText}</span></div>
      </div>
      <div className="hidden @xl:block text-right text-sm tabular-nums text-slate-600 dark:text-slate-300">{player.games} 場</div>
      <div className={`hidden @xl:block text-right text-sm font-bold tabular-nums ${DELTA_TONE_CLASSES[delta.tone]}`}>{deltaText}</div>
    </li>
  )
}

export default function RatingPanel({ leagueId, myManagerId }) {
  const [state, setState] = useState({ phase: 'loading', data: null })
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (!leagueId) return undefined
    const controller = new AbortController()
    setState((s) => (s.data ? s : { phase: 'loading', data: null }))
    getLeagueRatings(leagueId, { signal: controller.signal })
      .then((data) => setState({ phase: 'ready', data }))
      .catch((err) => {
        if (err?.name === 'AbortError') return
        // 沒有權限看這個聯盟：整個區塊不顯示（不是錯誤）
        if ([401, 403, 404].includes(err?.status)) setState({ phase: 'hidden', data: null })
        else setState({ phase: 'error', data: null })
      })
    return () => controller.abort()
  }, [leagueId, attempt])

  if (state.phase === 'hidden') return null

  const data = state.data
  return (
    <section data-testid="rating-panel" className="@container">
      <SectionHeading accent="bg-sky-500">玩家積分排行</SectionHeading>
      {state.phase === 'loading' && <Skeleton />}
      {state.phase === 'error' && (
        <div className={`${SURFACE} px-4 py-5 text-sm text-slate-600 dark:text-slate-300 flex items-center justify-between gap-3`}>
          <span>暫時讀不到玩家積分。</span>
          <button type="button" onClick={load} className="shrink-0 rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">重新載入</button>
        </div>
      )}
      {state.phase === 'ready' && (!data?.hasData || !data.players?.length) && <EmptyBoard />}
      {state.phase === 'ready' && data?.hasData && data.players?.length > 0 && (
        <>
          {data.isTestLeague && (
            <p data-testid="rating-test-note" className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              這是測試聯盟：對戰不計入積分，這裡只列出成員目前的帳號積分。
            </p>
          )}
          <div className={`${SURFACE} overflow-hidden`}>
            <div className={`hidden @xl:grid items-center gap-x-3 @xl:grid-cols-[2.5rem_minmax(0,1fr)_8rem_4.5rem_3.5rem_4.5rem] px-3 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800`} aria-hidden="true">
              <span className="text-center">名次</span><span>玩家</span><span>等級</span><span className="text-right">戰績分</span><span className="text-right">場數</span><span className="text-right">最近變動</span>
            </div>
            <ol className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.players.map((p) => <Row key={p.manager_id} player={p} isMe={myManagerId != null && String(p.manager_id) === String(myManagerId)} />)}
            </ol>
          </div>
          <TierLegend />
        </>
      )}
    </section>
  )
}
