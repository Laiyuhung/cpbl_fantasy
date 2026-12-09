'use client'
import { RankBadge } from '@/components/overview/shared'
import { Empty, Panel, TH, rankText } from './ui'

// 同一個盟歷年的最終名次（新的賽季在上面）。只顯示名次、暱稱與勝負場。
export default function SeriesRankings({ series, currentSeason }) {
  const seasons = [...(series?.seasons || [])].sort((a, b) => b.season - a.season)
  if (!seasons.length) return <Empty title="沒有歷年排名資料" />
  return (
    <div data-testid="series-rankings" className="space-y-4">
      {seasons.map((s) => {
        const hasRecord = s.rankings.some((r) => r.wins != null)
        return (
          <Panel key={s.season} title={`${s.season} 賽季`} description={[s.league_name, s.joined ? '我有參加' : '我沒有參加', s.season === currentSeason ? '目前檢視的賽季' : null].filter(Boolean).join('・')}>
            <div data-testid="series-season" data-season={s.season} className="overflow-x-auto">
              <table className="w-full min-w-[320px] border-collapse text-sm">
                <thead>
                  <tr>
                    <th className={`${TH} w-20`}>最終名次</th>
                    <th className={`${TH} text-left`}>玩家</th>
                    {hasRecord && <th className={TH}>W-L-T</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {s.rankings.map((r) => (
                    <tr key={r.rank} data-testid="series-row" data-rank={r.rank} className={`${r.me ? 'bg-cyan-500/5' : ''} hover:bg-slate-50 dark:hover:bg-white/5`}>
                      <td className="px-3 py-2.5 text-center">{r.rank <= 3 ? <RankBadge rank={r.rank} size="sm" /> : <span className="text-slate-600 dark:text-slate-300">{rankText(r.rank)}</span>}</td>
                      <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white"><div className="flex max-w-[12rem] items-center gap-1.5 sm:max-w-[20rem]">{r.rank === 1 && <span aria-hidden className="shrink-0">🏆</span>}<span className="min-w-0 truncate" title={r.nickname}>{r.nickname}</span>{r.me && <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-black text-cyan-700 dark:text-cyan-300">我</span>}</div></td>
                      {hasRecord && <td className="px-3 py-2.5 text-center font-mono text-slate-800 dark:text-slate-100">{r.wins != null ? `${r.wins}-${r.losses}-${r.ties}` : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )
      })}
    </div>
  )
}
