'use client'

import { useCallback, useEffect, useState } from 'react'
import { SectionHeading, SURFACE } from '@/components/overview/shared'
import { TierLegend, RankCell } from '@/components/overview/RatingPanel'
import TierBadge from '@/components/rating/TierBadge'
import { getLeaderboard, setRatingPrivacy } from '@/lib/client/api/rating'
import { errMsg } from '@/lib/client/clientError'
import { LEADERBOARD_TIER_KEYS, correctedPage } from '@/lib/shared/ratingLeaderboard'
import { deltaDisplay, DELTA_TONE_CLASSES } from '@/lib/shared/ratingTiers'
import { RATING_DEFAULTS } from '@/lib/shared/rating'

// 全站積分排行頁的內容（#484 PR 7）。資料來自 GET /api/ratings/leaderboard。
//   · 「我的名次」卡片：已上榜顯示名次與前 N%；還沒有結算對戰時顯示目前積分與等級、沒有名次；可以選擇不在榜單顯示自己。
//   · 榜單：只有完成 10 場的玩家；等級篩選、分頁。名次是全站名次（含選擇隱藏的人），所以篩選或隱藏後名次會跳號。
//   · 開季初榜單會很空：空狀態要說清楚怎麼來。
//   · 讀取一律不用瀏覽器快取（見 getLeaderboard）；頁碼超過總頁數時（有人剛隱藏、最後一頁空了）自動回到最後一頁再讀。
// 版面依「區塊自己的寬度」切換（container query，@xl＝36rem），與總覽頁的 RatingPanel 一致。

const ROW_GRID = 'grid items-center gap-x-3 gap-y-1 grid-cols-[2rem_minmax(0,1fr)_auto] @xl:grid-cols-[2.5rem_minmax(0,1fr)_8rem_4.5rem_3.5rem_4.5rem]'

function Skeleton() {
  return (
    <div data-testid="lb-skeleton" className={`${SURFACE} divide-y divide-slate-100 dark:divide-slate-800 animate-pulse`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-3">
          <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700" />
          <span className="h-4 flex-1 rounded bg-slate-200 dark:bg-slate-700" />
          <span className="h-4 w-16 rounded bg-slate-200 dark:bg-slate-700" />
        </div>
      ))}
    </div>
  )
}

function DeltaText({ value }) {
  const delta = deltaDisplay(value)
  return <span className={DELTA_TONE_CLASSES[delta.tone]}>{delta.arrow ? `${delta.arrow} ${delta.text}` : delta.text}</span>
}

function MyCard({ me, privacy, saving, privacyError, onToggle }) {
  const canHide = privacy?.available !== false
  return (
    <section data-testid="lb-me" data-provisional={me.provisional ? 'true' : 'false'} className={`${SURFACE} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="text-xs font-bold tracking-wider text-slate-600 dark:text-slate-400">我的名次</div>
          {me.provisional ? (
            <div className="mt-1 text-xl sm:text-2xl font-black text-slate-900 dark:text-white">尚未上榜</div>
          ) : (
            <div className="mt-1 flex items-baseline gap-2">
              <span data-testid="lb-me-rank" className="text-3xl sm:text-4xl font-black tabular-nums text-slate-900 dark:text-white">第 {me.rank} 名</span>
              <span data-testid="lb-me-percentile" className="text-sm font-bold text-slate-700 dark:text-slate-200">前 {me.percentile}%</span>
            </div>
          )}
        </div>
        <TierBadge tier={me.tier} games={me.games} size="md" />
        <div className="flex gap-5 text-sm">
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400">戰績分</div>
            <div data-testid="lb-me-rating" className="font-black tabular-nums text-slate-900 dark:text-white">{me.rating.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400">已完成</div>
            <div className="font-black tabular-nums text-slate-900 dark:text-white">{me.games} 場</div>
          </div>
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400">最近變動</div>
            <div className="font-black tabular-nums"><DeltaText value={me.delta_last} /></div>
          </div>
        </div>
      </div>
      {me.provisional && (
        <p data-testid="lb-me-note" className="mt-3 text-sm text-slate-700 dark:text-slate-300">
          你的積分與等級從一開始就有（起始分 {RATING_DEFAULTS.startRating} 分）；完成 {RATING_DEFAULTS.leaderboardMinGames} 場已結算的對戰後會出現在榜上並有名次；目前已完成 {me.games} 場。
        </p>
      )}

      <div className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-3">
        {canHide ? (
          <div className="flex items-start gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={me.hidden}
              aria-labelledby="lb-privacy-label"
              aria-describedby="lb-privacy-desc"
              data-testid="lb-privacy-toggle"
              disabled={saving}
              onClick={onToggle}
              className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-60 ${me.hidden ? 'bg-cyan-600 border-cyan-700' : 'bg-slate-300 border-slate-400 dark:bg-slate-600 dark:border-slate-500'}`}
            >
              <span aria-hidden="true" className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${me.hidden ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
            <div className="min-w-0 text-sm">
              <div id="lb-privacy-label" className="font-bold text-slate-900 dark:text-white">不在排行榜顯示我</div>
              <div id="lb-privacy-desc" data-testid="lb-privacy-desc" className="mt-0.5 text-slate-600 dark:text-slate-400">
                {me.hidden
                  ? '你目前選擇不在排行榜顯示：其他人看不到你，你仍看得到自己的名次與前 N%。'
                  : '開啟後，你不會出現在榜單列表；你自己仍看得到名次，名次與前 N% 也不受影響。'}
              </div>
              {privacyError && <div role="alert" data-testid="lb-privacy-error" className="mt-1 font-semibold text-rose-700 dark:text-rose-300">{privacyError}</div>}
            </div>
          </div>
        ) : (
          <p data-testid="lb-privacy-off" className="text-sm text-slate-600 dark:text-slate-400">「不在排行榜顯示我」的功能尚未啟用。</p>
        )}
      </div>
    </section>
  )
}

function Row({ player }) {
  return (
    <li
      data-testid="lb-row"
      data-me={player.isMe ? 'true' : 'false'}
      className={`${ROW_GRID} px-3 py-2.5 ${player.isMe ? 'bg-cyan-50 ring-1 ring-inset ring-cyan-500/50 dark:bg-cyan-500/10' : ''}`}
    >
      <RankCell rank={player.rank} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-bold text-slate-900 dark:text-white truncate" title={player.name}>{player.name}</span>
          {player.isMe && <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-200">你</span>}
        </div>
        <div className="mt-1 @xl:hidden"><TierBadge tier={player.tier} games={player.games} size="sm" /></div>
      </div>
      <div className="hidden @xl:block"><TierBadge tier={player.tier} games={player.games} size="sm" /></div>
      <div className="text-right">
        <div data-testid="lb-rating" className="font-black tabular-nums text-slate-900 dark:text-white">{player.rating.toFixed(2)}</div>
        <div className="@xl:hidden text-[11px] tabular-nums text-slate-600 dark:text-slate-400">{player.games} 場 · <DeltaText value={player.delta_last} /></div>
      </div>
      <div className="hidden @xl:block text-right text-sm tabular-nums text-slate-600 dark:text-slate-300">{player.games} 場</div>
      <div className="hidden @xl:block text-right text-sm font-bold tabular-nums"><DeltaText value={player.delta_last} /></div>
    </li>
  )
}

function EmptyBoard() {
  return (
    <div data-testid="lb-empty" className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 px-5 py-8 text-center">
      <div className="mx-auto mb-3 flex w-12 h-12 items-center justify-center rounded-2xl bg-sky-500/10">
        <TierBadge tier="diamond" iconOnly size="sm" />
      </div>
      <p className="font-bold text-slate-700 dark:text-slate-200">還沒有人上榜</p>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">賽季開始後，每週對戰結算完成，這裡會顯示積分與等級。</p>
    </div>
  )
}

function TierFilter({ value, onChange }) {
  const chip = 'rounded-full border px-2.5 py-1 text-sm font-bold transition-colors'
  const on = 'border-cyan-600 ring-2 ring-cyan-500/60 bg-white dark:bg-slate-800'
  const off = 'border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:bg-white dark:hover:bg-slate-800'
  return (
    <div role="group" aria-label="依等級篩選" data-testid="lb-filter" className="flex flex-wrap items-center gap-2">
      <button type="button" aria-pressed={value === null} data-testid="lb-filter-all" onClick={() => onChange(null)} className={`${chip} text-slate-800 dark:text-slate-100 ${value === null ? on : off}`}>全部</button>
      {LEADERBOARD_TIER_KEYS.map((key) => (
        <button key={key} type="button" aria-pressed={value === key} data-testid={`lb-filter-${key}`} onClick={() => onChange(key)} className={`${chip} px-1.5 ${value === key ? on : off}`}>
          <TierBadge tier={key} size="sm" />
        </button>
      ))}
    </div>
  )
}

export default function Leaderboard() {
  const [phase, setPhase] = useState('loading') // loading | ready | error
  const [data, setData] = useState(null)
  const [errorText, setErrorText] = useState('')
  const [tier, setTier] = useState(null)
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [privacyError, setPrivacyError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    getLeaderboard({ tier: tier || undefined, page, signal: controller.signal })
      .then((json) => {
        // 要求的頁已經不存在（例如共 51 人、在第 2 頁的人選擇隱藏後只剩 50 人）：換到最後一頁重讀，不顯示空榜
        const fix = correctedPage(page, json)
        if (fix !== null && fix !== page) { setPage(fix); return }
        setData(json)
        setPhase('ready')
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return
        setErrorText(errMsg(err, '暫時讀不到積分排行。'))
        setPhase('error')
      })
    return () => controller.abort()
  }, [tier, page, attempt])

  const reload = useCallback(() => { setPhase('loading'); setAttempt((n) => n + 1) }, [])
  const changeTier = useCallback((next) => { setTier(next); setPage(1) }, [])

  const toggleHidden = useCallback(async () => {
    if (!data?.me || saving) return
    const next = !data.me.hidden
    setSaving(true)
    setPrivacyError('')
    try {
      await setRatingPrivacy(next)
      // 改完回第一頁重讀：自己可能剛好是最後一頁唯一的人，隱藏後那一頁就不存在了
      setPage(1)
      setAttempt((n) => n + 1)
    } catch (err) {
      setPrivacyError(errMsg(err, '儲存失敗，請稍後再試'))
    } finally {
      setSaving(false)
    }
  }, [data, saving])

  return (
    <div data-testid="rating-leaderboard" className="@container space-y-6">
      {phase === 'loading' && !data && <Skeleton />}
      {phase === 'error' && (
        <div data-testid="lb-error" className={`${SURFACE} px-4 py-5 text-sm text-slate-700 dark:text-slate-300 flex items-center justify-between gap-3`}>
          <span>{errorText || '暫時讀不到積分排行。'}</span>
          <button type="button" onClick={reload} className="shrink-0 rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">重新載入</button>
        </div>
      )}
      {data && (
        <>
          <MyCard me={data.me} privacy={data.privacy} saving={saving} privacyError={privacyError} onToggle={toggleHidden} />
          <section aria-labelledby="lb-board-title">
            <SectionHeading accent="bg-sky-500">
              <span id="lb-board-title">排行榜</span>
            </SectionHeading>
            {!data.hasData ? (
              <>
                <EmptyBoard />
                <div className="mt-3"><TierLegend /></div>
              </>
            ) : (
              <>
                <div className="mb-3"><TierFilter value={tier} onChange={changeTier} /></div>
                <div className={`${phase === 'loading' ? 'opacity-60' : ''} transition-opacity`} aria-busy={phase === 'loading'}>
                  {data.players.length === 0 ? (
                    <div data-testid="lb-none" className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 px-5 py-6 text-center text-sm text-slate-700 dark:text-slate-300">
                      {tier ? '這個等級目前沒有玩家。' : '目前沒有可以顯示的玩家。'}
                    </div>
                  ) : (
                    <div className={`${SURFACE} overflow-hidden`}>
                      <div className="hidden @xl:grid items-center gap-x-3 @xl:grid-cols-[2.5rem_minmax(0,1fr)_8rem_4.5rem_3.5rem_4.5rem] px-3 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800" aria-hidden="true">
                        <span className="text-center">名次</span><span>玩家</span><span>等級</span><span className="text-right">戰績分</span><span className="text-right">場數</span><span className="text-right">最近變動</span>
                      </div>
                      <ol className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.players.map((p, i) => <Row key={`${data.page}-${i}-${p.rank}`} player={p} />)}
                      </ol>
                    </div>
                  )}
                </div>
                {data.pages > 1 && (
                  <nav aria-label="榜單分頁" className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-700 dark:text-slate-300">
                    <button type="button" data-testid="lb-prev" disabled={page <= 1 || phase === 'loading'} onClick={() => setPage((n) => Math.max(1, n - 1))} className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">上一頁</button>
                    <span data-testid="lb-page-info" className="tabular-nums">第 {data.page} / {data.pages} 頁・共 {data.listTotal} 人</span>
                    <button type="button" data-testid="lb-next" disabled={!data.hasMore || phase === 'loading'} onClick={() => setPage((n) => n + 1)} className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">下一頁</button>
                  </nav>
                )}
                <TierLegend />
              </>
            )}
          </section>
        </>
      )}
    </div>
  )
}
