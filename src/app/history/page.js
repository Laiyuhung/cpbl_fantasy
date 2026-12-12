'use client'
// 歷史賽季：我參加過的已結束賽季（管理員可看全部），加上跨賽季的個人成績。點聯盟進去看戰績、對戰、季後賽、異動、選秀、設定。
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { FormHero, Chip, StateScreen } from '@/components/leagueForm/ui'
import { RankBadge, SCORING_TYPE_LABELS } from '@/components/overview/shared'
import { Empty, Loading, fmtRecord, rankText } from '@/components/history/ui'
import { errMsg } from '@/lib/client/clientError'

const STAT_CARD = 'rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-sm dark:border-white/10 dark:bg-slate-900/70'

function Stat({ label, value, sub, testid }) {
  return (
    <div className={STAT_CARD} data-testid={testid}>
      <div className="text-[11px] font-bold tracking-wider text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 whitespace-nowrap text-xl font-black tabular-nums text-slate-900 sm:text-2xl dark:text-white">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sub}</div>}
    </div>
  )
}

export default function HistoryPage() {
  const [state, setState] = useState({ loading: true, error: '', data: null })
  const [includeTest, setIncludeTest] = useState(false)
  const [season, setSeason] = useState(null)

  useEffect(() => {
    let cancelled = false
    setState((s) => ({ ...s, loading: true }))
    fetch(`/api/history${includeTest ? '?includeTest=1' : ''}`)
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (cancelled) return
        if (!ok || !j.success) return setState({ loading: false, error: j.error || '讀取失敗', data: null })
        setState({ loading: false, error: '', data: j })
        // 網址帶 ?season=2026（從聯盟頁切換賽季過來）就直接停在那個賽季
        const fromUrl = new URLSearchParams(window.location.search).get('season')
        setSeason((cur) => {
          const valid = (v) => v && j.seasons.some((s) => String(s.season) === String(v))
          return valid(cur) ? cur : valid(fromUrl) ? fromUrl : j.seasons[0]?.season ?? null
        })
      })
      .catch((e) => !cancelled && setState({ loading: false, error: errMsg(e, '讀取失敗'), data: null }))
    return () => { cancelled = true }
  }, [includeTest])

  const { data } = state
  const current = useMemo(() => data?.seasons.find((s) => String(s.season) === String(season)), [data, season])

  if (state.error) return <StateScreen tone="red" title="無法顯示歷史賽季" text={state.error} />

  const ov = data?.overview
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-8">
      <FormHero eyebrow="HISTORY" title="歷史賽季" subtitle="回顧已結束賽季的戰績、每週對戰、季後賽、異動與選秀。">
        {data && <Chip tone="cyan">{data.seasons.length} 個賽季</Chip>}
        {data && <Chip>{data.seasons.reduce((n, s) => n + s.leagues.length, 0)} 個聯盟</Chip>}
      </FormHero>

      {state.loading && !data ? <Loading /> : (
        <>
          {/* 跨賽季個人總覽 */}
          <section data-testid="history-overview" className="space-y-3">
            <h2 className="flex items-center gap-2.5 text-lg font-black text-slate-900 dark:text-white"><span className="h-5 w-1.5 rounded-full bg-cyan-500" />我的歷年成績</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">計分方式不同，勝敗與名次的意義不一樣，所以類別制、One Win、Fantasy Points 分開統計。</p>
            {ov.groups.length === 0 && <Empty title="還沒有參加過的聯盟" />}
            {ov.groups.map((g) => (
              <div key={g.scoring_type} data-testid="ov-group" data-type={g.scoring_type} className="space-y-3">
                <h3 className="text-sm font-black text-cyan-700 dark:text-cyan-300">{SCORING_TYPE_LABELS[g.scoring_type] || g.scoring_type}</h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <Stat testid="ov-leagues" label="參加聯盟" value={g.leagues} />
                  <Stat testid="ov-titles" label="冠軍" value={g.titles} sub={g.podiums ? `前三名 ${g.podiums} 次` : null} />
                  <Stat testid="ov-best" label="最佳名次" value={g.best_rank ? rankText(g.best_rank) : '—'} />
                  <Stat testid="ov-record" label="累計戰績" value={fmtRecord(g.wins, g.losses, g.ties)} sub="例行賽 W-L-T" />
                  <Stat label="賽季數" value={g.by_season.length} />
                </div>
                {g.by_season.length > 1 && (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/70">
                    <table className="w-full text-sm">
                      <thead><tr className="text-xs text-slate-500 dark:text-slate-400"><th className="px-3 py-2 text-left sm:px-4">賽季</th><th className="px-2 py-2 sm:px-3">聯盟</th><th className="px-2 py-2 sm:px-3">冠軍</th><th className="px-2 py-2 sm:px-3">戰績<span className="block text-[10px] font-semibold opacity-70">(W-L-T)</span></th></tr></thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {g.by_season.map((s) => (
                          <tr key={s.season}><td className="px-4 py-2 font-bold text-slate-900 dark:text-white">{s.season}</td><td className="px-3 py-2 text-center">{s.leagues}</td><td className="px-3 py-2 text-center">{s.titles}</td><td className="px-3 py-2 text-center font-mono">{fmtRecord(s.wins, s.losses, s.ties)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </section>

          {/* 賽季與聯盟 */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="賽季" className="flex flex-wrap gap-2">
                {data.seasons.map((s) => (
                  <button key={s.season} role="tab" aria-selected={String(s.season) === String(season)} data-testid={`season-${s.season}`} onClick={() => { setSeason(s.season); window.history.replaceState(null, '', `?season=${s.season}`) }}
                    className={`rounded-full border px-4 py-1.5 text-sm font-bold transition-colors ${String(s.season) === String(season)
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'}`}>
                    {s.season} 賽季 <span className="ml-1 text-xs opacity-70">{s.leagues.length}</span>
                  </button>
                ))}
              </div>
              {data.isSiteAdmin && (
                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                  <input type="checkbox" data-testid="include-test" checked={includeTest} onChange={(e) => setIncludeTest(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                  顯示測試聯盟
                </label>
              )}
            </div>

            {!current ? (
              <Empty title="還沒有歷史賽季" text="你參加的聯盟結束後，會出現在這裡。" />
            ) : (
              <div data-testid="history-leagues" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {current.leagues.map((l) => (
                  <Link key={l.league_id} href={`/history/${l.league_id}`} data-testid="history-league-card"
                    className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-cyan-400 dark:border-white/10 dark:bg-slate-900/70 dark:hover:border-cyan-400/60">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-black text-slate-900 group-hover:text-cyan-700 dark:text-white dark:group-hover:text-cyan-300">{l.name}</h3>
                        <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">{SCORING_TYPE_LABELS[l.scoring_type] || l.scoring_type}</span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">{l.teams} 隊</span>
                          {l.is_test && <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">測試</span>}
                        </div>
                      </div>
                      {l.me?.final_rank ? <RankBadge rank={l.me.final_rank} /> : null}
                    </div>
                    <div className="mt-3 space-y-1 text-sm">
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-300"><span>🏆 冠軍</span><b className="text-slate-900 dark:text-white">{l.champion?.nickname || '—'}</b></div>
                      {l.me ? (
                        <>
                          <div className="flex items-center justify-between text-slate-600 dark:text-slate-300"><span>我（{l.me.nickname}）</span><b className="text-slate-900 dark:text-white">{rankText(l.me.final_rank)}</b></div>
                          <div className="flex items-center justify-between text-slate-600 dark:text-slate-300"><span>例行賽戰績</span><b className="font-mono text-slate-900 dark:text-white">{fmtRecord(l.me.wins, l.me.losses, l.me.ties)}</b></div>
                        </>
                      ) : (
                        <div className="text-xs text-slate-400">（你不是這個聯盟的成員，以管理員身分檢視）</div>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
