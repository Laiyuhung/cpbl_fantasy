'use client'
// 單一歷史聯盟：戰績、每週對戰、季後賽、異動、選秀、設定。全部是已封存的固定資料，不再即時計算。
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { FormHero, Chip, StateScreen } from '@/components/leagueForm/ui'
import { SCORING_TYPE_LABELS } from '@/components/overview/shared'
import { Loading, managerLabel, rankText } from '@/components/history/ui'
import StandingsTab from '@/components/history/StandingsTab'
import MatchupsTab from '@/components/history/MatchupsTab'
import PlayoffTab from '@/components/history/PlayoffTab'
import TransactionsTab from '@/components/history/TransactionsTab'
import DraftTab from '@/components/history/DraftTab'
import SettingsTab from '@/components/history/SettingsTab'
import SeasonSwitcher from '@/components/history/SeasonSwitcher'
import SeriesRankings from '@/components/history/SeriesRankings'
import { errMsg } from '@/lib/client/clientError'

const TABS = [
  { key: 'standings', label: '戰績' },
  { key: 'matchups', label: '每週對戰' },
  { key: 'playoffs', label: '季後賽' },
  { key: 'transactions', label: '異動' },
  { key: 'draft', label: '選秀' },
  { key: 'settings', label: '設定' },
]
const readHash = () => { const h = typeof window === 'undefined' ? '' : window.location.hash.replace('#', ''); return TABS.some((t) => t.key === h) || h === 'series' ? h : 'standings' }

export default function HistoryLeaguePage() {
  const { leagueId } = useParams()
  const [state, setState] = useState({ loading: true, error: '', status: 0, data: null })
  const [tab, setTab] = useState('standings')
  const [series, setSeries] = useState(null) // 同一個盟歷年排名；null＝還沒讀到或沒有權限

  useEffect(() => {
    setTab(readHash())
    const onHash = () => setTab(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((key) => { window.location.hash = key }, [])

  useEffect(() => {
    if (!leagueId) return
    let cancelled = false
    fetch(`/api/history/${leagueId}`).then((r) => r.json().then((j) => ({ status: r.status, j }))).then(({ status, j }) => {
      if (cancelled) return
      setState(j.success ? { loading: false, error: '', status, data: j } : { loading: false, error: j.error || '讀取失敗', status, data: null })
    }).catch((e) => !cancelled && setState({ loading: false, error: errMsg(e), status: 0, data: null }))
    fetch(`/api/history/${leagueId}/series`).then((r) => r.json()).then((j) => !cancelled && setSeries(j.success ? j : null)).catch(() => {})
    return () => { cancelled = true }
  }, [leagueId])

  if (state.loading) return <div className="mx-auto max-w-6xl px-4 py-8"><Loading /></div>
  // 沒參加這一年、但參加過同一個盟的其他年：只能看歷年排名，其他資訊都看不到
  if (state.status === 403 && series) {
    const cur = series.seasons.find((s) => s.league_id === leagueId)
    const mine = series.joined_seasons.slice().sort().join('、')
    return (
      <div data-testid="series-only" className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:py-8">
        <Link href="/history" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300">‹ 歷史賽季</Link>
        <FormHero eyebrow={cur ? `${cur.season} 賽季` : '歷史賽季'} title={cur?.league_name || '歷年排名'} subtitle="你沒有參加這一年，只能看這個盟歷年的最終排名。">
          <Chip tone="amber">我參加過：{mine} 賽季</Chip>
        </FormHero>
        <SeriesRankings series={series} currentSeason={cur?.season} />
      </div>
    )
  }
  if (state.error) return <StateScreen tone="red" title={state.status === 403 ? '你沒有參加過這個聯盟' : state.status === 404 ? '找不到這個歷史聯盟' : '無法顯示'} text={state.status === 404 ? `${state.error}。賽季結束後，管理員封存了這個聯盟才會出現在歷史賽季。` : state.status === 403 ? '這個聯盟的歷史（戰績、對戰、異動、選秀等）只有當年參加的玩家與網站管理員可以查看。' : state.error} actionHref="/history" actionLabel="回歷史賽季" />

  const { data } = state
  const league = data.league
  const champion = data.members.find((m) => m.manager_id === data.champion_id)
  const myFinal = data.final_ranks[data.me.manager_id]
  const hasSeries = (series?.seasons.length || 0) > 1 // 同一個盟有不只一個賽季才出現「歷年排名」分頁
  const tabs = hasSeries ? [...TABS, { key: 'series', label: '歷年排名' }] : TABS
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:py-8">
      <Link href="/history" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300">‹ 歷史賽季</Link>
      <FormHero eyebrow={`${league.season} 賽季`} title={league.name} subtitle={champion ? `🏆 冠軍：${managerLabel(champion)}` : null}>
        <Chip tone="cyan">{SCORING_TYPE_LABELS[league.settings.scoring_type] || league.settings.scoring_type}</Chip>
        <Chip>{data.members.length} 隊</Chip>
        {league.is_test && <Chip tone="amber">測試聯盟</Chip>}
        {data.me.in_league && myFinal ? <Chip tone="amber">我：{rankText(myFinal)}</Chip> : null}
        <SeasonSwitcher season={league.season} isTest={league.is_test} tab={tab} />
      </FormHero>

      <div role="tablist" aria-label="聯盟內容" className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-white/10">
        {tabs.map((t) => {
          const count = t.key === 'transactions' ? data.counts.transactions : t.key === 'draft' ? data.counts.picks : null
          const active = tab === t.key
          return (
            <button key={t.key} role="tab" aria-selected={active} data-testid={`tab-${t.key}`} onClick={() => go(t.key)}
              className={`shrink-0 border-b-2 px-4 py-3 text-sm font-bold transition-colors sm:px-6 ${active ? 'border-cyan-500 bg-cyan-500/5 text-cyan-600 dark:text-cyan-300' : 'border-transparent text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300'}`}>
              {t.label}{count ? <span className="ml-1.5 text-xs opacity-60">{count}</span> : null}
            </button>
          )
        })}
      </div>

      {tab === 'standings' && <StandingsTab data={data} />}
      {tab === 'matchups' && <MatchupsTab leagueId={leagueId} data={data} />}
      {tab === 'playoffs' && <PlayoffTab data={data} />}
      {tab === 'transactions' && <TransactionsTab leagueId={leagueId} data={data} />}
      {tab === 'draft' && <DraftTab leagueId={leagueId} data={data} />}
      {tab === 'settings' && <SettingsTab data={data} />}
      {tab === 'series' && hasSeries && <SeriesRankings series={series} currentSeason={league.season} />}
    </div>
  )
}
