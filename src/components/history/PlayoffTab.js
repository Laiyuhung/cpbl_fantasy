'use client'
import { translateWeekLabel } from '@/components/overview/shared'
import PlayoffBracket from '@/components/overview/PlayoffBracket'
import { playoffViewMode } from '@/lib/shared/historyPlayoffPlan'
import { playoffTieText } from '@/lib/shared/tieNoteText'
import { playoffConfigText } from '@/lib/shared/playoffConfigText'
import { Empty, Panel, managerLabel, rankText } from './ui'

// 季後賽：對戰圖與種子排名。對戰圖用和聯盟總覽同一個新版元件（PlayoffBracket，資料 playoffs.plan 由伺服器附上、只含真正打過的場次）；
// 讀不到 plan 時退回下面原本的依輪次排列（贏的一方標示出來）。
export default function PlayoffTab({ data }) {
  const { playoffs, members, final_ranks: finals, champion_id: championId } = data
  const memberBy = Object.fromEntries(members.map((m) => [m.manager_id, m]))
  const seedToManager = Object.fromEntries((playoffs.seeds || []).map((s) => [s.seed, s.manager_id]))
  const tieReasons = playoffs.tie_reasons || {}
  const matchBy = Object.fromEntries((playoffs.matchups || []).map((m) => [m.id, m]))
  const eliminated = new Set((playoffs.eliminated || []).filter((e) => e.eliminated).map((e) => e.manager_id))
  const bracket = playoffs.bracket || []
  const viewMode = playoffViewMode(playoffs)
  if (!bracket.length && !(playoffs.seeds || []).length) return <Empty title="這個聯盟沒有季後賽" text={data.league.settings.playoffs ? `設定：${playoffConfigText(data.league.settings.playoffs)}` : null} />

  const rounds = [...new Set(bracket.map((b) => b.round_number))].sort((a, b) => a - b)
  // 平手的場次：winner_manager_id 會是空的，勝者記在 tiebreak_winner_id（依聯盟設定的平手判定）
  const winnerOf = (m) => (m ? m.winner_manager_id || m.tiebreak_winner_id || tieReasons[m.id]?.winner_manager_id || null : null) // 較舊的聯盟沒記錄平手勝者時，用依規則推算的
  const side = (seed, managerId, score, isWinner, tieNote) => {
    const mid = managerId || seedToManager[seed]
    return (
      <div className={`flex items-center justify-between gap-3 px-3 py-2 ${isWinner ? 'bg-cyan-500/10' : ''}`}>
        <div className="flex min-w-0 items-center gap-2">
          {tieNote && <span title="雙方比分相同，依聯盟設定的平手判定決勝" className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-black text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">平手判定</span>}
          {seed ? <span className="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-black text-slate-600 dark:bg-slate-700 dark:text-slate-200">#{seed}</span> : null}
          <span className={`truncate text-sm ${isWinner ? 'font-black text-cyan-700 dark:text-cyan-300' : 'font-bold text-slate-800 dark:text-slate-100'}`}>{mid ? managerLabel(memberBy[mid]) : '—'}</span>
        </div>
        {score !== undefined && score !== null && <span className={`font-mono text-base font-black tabular-nums ${isWinner ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-700 dark:text-slate-300'}`}>{score}</span>}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {viewMode === 'bracket' ? (
        <PlayoffBracket plan={playoffs.plan} myManagerId={data.me?.manager_id} className="" />
      ) : (
        <Panel title="季後賽對戰圖" description={data.league.settings.playoffs ? `設定：${playoffConfigText(data.league.settings.playoffs)}` : null} testid="playoff-bracket">
          <div className="overflow-x-auto p-4 sm:p-6">
            <div className="flex min-w-max gap-6">
              {rounds.map((r) => (
                <div key={r} className="flex w-64 flex-col justify-around gap-3">
                  <div className="text-center text-xs font-black tracking-widest text-slate-500 dark:text-slate-400">{translateWeekLabel(bracket.find((b) => b.round_number === r)?.bracket_label) || `第 ${r} 輪`}</div>
                  {bracket.filter((b) => b.round_number === r).map((b) => {
                    const m = matchBy[b.matchup_id]
                    const bye = b.bracket_type === 'bye' || !b.manager_b_seed
                    const aId = m?.manager_id_a, bId = m?.manager_id_b
                    return (
                      <div key={b.matchup_id || `${r}-${b.manager_a_seed}`} data-testid="bracket-match" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-800/60">
                        {side(b.manager_a_seed, aId, m?.score_a, !!aId && winnerOf(m) === aId, !!aId && !m?.winner_manager_id && winnerOf(m) === aId)}
                        <div className="border-t border-slate-100 dark:border-white/5" />
                        {bye ? <div className="px-3 py-2 text-xs font-bold text-slate-400">輪空（直接晉級）</div> : side(b.manager_b_seed, bId, m?.score_b, !!bId && winnerOf(m) === bId, !!bId && !m?.winner_manager_id && winnerOf(m) === bId)}
                        {m && tieReasons[m.id] && (
                          <div data-testid="playoff-tie-reason" className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold leading-snug text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-200">
                            平手判定：{playoffTieText(tieReasons[m.id])}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </Panel>
      )}

      <Panel title="季後賽種子與最終名次">
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {(playoffs.seeds || []).map((s) => (
            <li key={s.manager_id} className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
              <div className="flex items-center gap-3">
                <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-black text-slate-600 dark:bg-slate-700 dark:text-slate-200">#{s.seed}</span>
                <span className="font-bold text-slate-900 dark:text-white">{managerLabel(memberBy[s.manager_id])}</span>
                {s.manager_id === championId && <span title="冠軍">🏆</span>}
              </div>
              <div className="text-sm text-slate-600 dark:text-slate-300">{rankText(finals[s.manager_id])}{eliminated.has(s.manager_id) && <span className="ml-2 text-xs text-slate-400">已淘汰</span>}</div>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}
