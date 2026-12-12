'use client'

import { SURFACE, SectionHeading, TeamAvatar, LoadingBlock, EmptyState } from './shared'
import { getRoleLabel } from '@/lib/shared/roles'

const MEDALS = {
  1: { emoji: '🥇', ring: 'border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10', label: '冠軍' },
  2: { emoji: '🥈', ring: 'border-slate-300 bg-slate-50 dark:border-slate-500/40 dark:bg-slate-500/10', label: '亞軍' },
  3: { emoji: '🥉', ring: 'border-orange-300 bg-orange-50 dark:border-orange-600/40 dark:bg-orange-600/10', label: '季軍' },
}

export default function FinalStandingsCard({ finalStandings, loading, members, myManagerId }) {
  const find = (id) => members.find((m) => m.manager_id === id)
  const sorted = [...finalStandings].sort((a, b) => a.rank - b.rank)
  const podium = sorted.filter((s) => s.rank <= 3)
  const rest = sorted.filter((s) => s.rank > 3)

  return (
    <section>
      <SectionHeading
        accent="bg-amber-500"
        aside={<span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">🏆 球季結束</span>}
      >
        最終名次
      </SectionHeading>

      {loading ? (
        <LoadingBlock label="載入最終名次中…" height="h-32" />
      ) : sorted.length === 0 ? (
        <EmptyState icon="🏆" title="尚無最終名次資料" />
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {podium.map((standing) => {
              const member = find(standing.manager_id)
              const medal = MEDALS[standing.rank]
              const isMe = String(standing.manager_id) === String(myManagerId)
              return (
                <div key={standing.id} className={`relative rounded-2xl border p-4 ${medal.ring} ${isMe ? 'ring-2 ring-cyan-500/50' : ''}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-3xl">{medal.emoji}</span>
                    <span className="text-xs font-black tracking-wider text-slate-500 dark:text-slate-300">{medal.label}</span>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <TeamAvatar name={member?.nickname} highlight={isMe} size="lg" />
                    <div className="min-w-0">
                      <div className="font-black text-slate-900 dark:text-white truncate">{member?.nickname || member?.managers?.name || '未知隊伍'}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{member?.managers?.name || ''}</div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {rest.length > 0 && (
            <ul className={`${SURFACE} divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden`}>
              {rest.map((standing) => {
                const member = find(standing.manager_id)
                const isMe = String(standing.manager_id) === String(myManagerId)
                return (
                  <li key={standing.id} className={`flex items-center gap-3 px-4 py-2.5 ${isMe ? 'bg-cyan-50/80 dark:bg-cyan-500/10' : ''}`}>
                    <span className="w-7 text-center text-sm font-black text-slate-400 tabular-nums">{standing.rank}</span>
                    <TeamAvatar name={member?.nickname} highlight={isMe} size="sm" />
                    <span className="font-bold text-sm text-slate-900 dark:text-white truncate flex-1">{member?.nickname || member?.managers?.name || '未知隊伍'}</span>
                    <span className="text-[11px] text-slate-400">{getRoleLabel(member?.role)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
