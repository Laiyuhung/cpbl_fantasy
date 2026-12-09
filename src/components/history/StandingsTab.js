'use client'
import { RankBadge, StreakChip } from '@/components/overview/shared'
import { Empty, Panel, TH, fmtPct, rankText } from './ui'

// 最終戰績：例行賽排名與勝敗和，以及季後賽後的最終名次。
export default function StandingsTab({ data }) {
  const { standings, members, final_ranks: finals, me } = data
  const memberBy = Object.fromEntries(members.map((m) => [m.manager_id, m]))
  if (!standings.length) return <Empty title="沒有戰績資料" />

  // 前三名：用最終名次（季後賽後）；沒有最終名次就用例行賽排名
  const rankOf = (id) => finals[id] ?? standings.find((s) => s.manager_id === id)?.rank
  const standBy = Object.fromEntries(standings.map((s) => [s.manager_id, s]))
  const podium = members
    .map((m) => ({ m, rank: rankOf(m.manager_id) }))
    .filter((p) => p.rank >= 1 && p.rank <= 3)
    .sort((a, b) => a.rank - b.rank)
  const MEDAL = {
    1: { icon: '🥇', label: '冠軍', box: 'border-amber-300/70 bg-amber-50 dark:border-amber-400/40 dark:bg-amber-500/10', text: 'text-amber-700 dark:text-amber-300' },
    2: { icon: '🥈', label: '亞軍', box: 'border-slate-300 bg-slate-50 dark:border-slate-400/40 dark:bg-slate-400/10', text: 'text-slate-600 dark:text-slate-200' },
    3: { icon: '🥉', label: '季軍', box: 'border-orange-300/70 bg-orange-50 dark:border-orange-400/40 dark:bg-orange-500/10', text: 'text-orange-700 dark:text-orange-300' },
  }
  return (
    <div className="space-y-4">
      {podium.length > 0 && (
        <section data-testid="league-podium" aria-label="前三名" className={`grid grid-cols-1 gap-3 ${podium.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          {podium.map(({ m, rank }) => {
            const md = MEDAL[rank]
            const st = standBy[m.manager_id]
            const isMe = m.manager_id === me.manager_id
            return (
              <div key={m.manager_id} data-testid="podium-place" data-rank={rank} className={`min-w-0 rounded-2xl border px-4 py-4 ${md.box} ${isMe ? 'ring-2 ring-cyan-400/60' : ''}`}>
                <div className={`flex items-center gap-2 text-sm font-black tracking-wider ${md.text}`}><span aria-hidden className="text-xl">{md.icon}</span>{md.label}</div>
                <div className="mt-2 flex items-center gap-2 text-lg font-black text-slate-900 dark:text-white"><span className="min-w-0 truncate" title={m.nickname}>{m.nickname}</span>{isMe && <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-black text-cyan-700 dark:text-cyan-300">我</span>}</div>
                {m.name && <div className="truncate text-xs text-slate-500 dark:text-slate-400">{m.name}</div>}
                {st && <div className="mt-2 font-mono text-sm text-slate-600 dark:text-slate-300">例行賽 {st.wins}-{st.losses}-{st.ties}</div>}
              </div>
            )
          })}
        </section>
      )}
    <Panel title="最終戰績" description="例行賽的 W-L-T 與排名，以及季後賽結束後的最終名次。">
      <div className="overflow-x-auto">
        <table data-testid="standings-table" className="w-full min-w-[560px] border-collapse text-sm">
          <thead>
            <tr>
              <th className={`${TH} w-16`}>例行賽</th>
              <th className={`${TH} text-left`}>玩家</th>
              <th className={TH}>W-L-T</th>
              <th className={TH}>勝率</th>
              <th className={TH}>連勝／連敗</th>
              <th className={TH}>最終名次</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {standings.map((s) => {
              const final = finals[s.manager_id]
              const isMe = s.manager_id === me.manager_id
              const m = memberBy[s.manager_id]
              return (
                <tr key={s.manager_id} data-testid="standings-row" className={`${isMe ? 'bg-cyan-500/10' : 'odd:bg-white even:bg-slate-50 dark:odd:bg-transparent dark:even:bg-white/[0.09]'} hover:bg-cyan-50 dark:hover:bg-cyan-500/10`}>
                  <td className="px-3 py-2.5 text-center"><RankBadge rank={s.rank} size="sm" /></td>
                  <td className="px-3 py-2.5">
                    <div className="flex max-w-[14rem] items-center gap-1.5 font-bold text-slate-900 dark:text-white sm:max-w-[22rem]"><span className="min-w-0 truncate" title={s.nickname || m?.nickname}>{s.nickname || m?.nickname}</span>{isMe && <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-black text-cyan-700 dark:text-cyan-300">我</span>}</div>
                    {m?.name && <div className="text-xs text-slate-500 dark:text-slate-400">{m.name}</div>}
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono text-slate-800 dark:text-slate-100">{s.wins}-{s.losses}-{s.ties}</td>
                  <td className="px-3 py-2.5 text-center font-mono text-slate-600 dark:text-slate-300">{fmtPct(s.wins, s.losses, s.ties)}</td>
                  <td className="px-3 py-2.5 text-center"><StreakChip streak={s.streak} /></td>
                  <td className="px-3 py-2.5 text-center">
                    {final ? <span className={`inline-flex items-center gap-1.5 font-bold ${final === 1 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-700 dark:text-slate-200'}`}>{final === 1 && '🏆'}{rankText(final)}</span> : <span className="text-slate-400">—</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Panel>
    </div>
  )
}
