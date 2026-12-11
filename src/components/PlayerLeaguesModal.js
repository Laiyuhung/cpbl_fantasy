'use client'
// 後台：某位玩家參與的聯盟與總成績（資料來自 /api/managers/<id>/leagues）
import { useEffect, useState } from 'react'
import ModalShell, { MODAL_GHOST_BTN } from '@/components/ModalShell'
import { STATUS_LABELS, optionLabel } from '@/components/leagueForm/labels'

const shortType = (t) => (optionLabel('Scoring Type', t) || '—').split('（')[0]
const rankText = (n) => (n == null ? '—' : n === 1 ? '🏆 冠軍' : `第 ${n} 名`)

export default function PlayerLeaguesModal({ manager, onClose, leagueId = '', reveal = false }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const id = manager?.id

  useEffect(() => {
    if (!id) return
    let alive = true
    setData(null); setError('')
    fetch(`/api/managers/${id}/leagues${reveal ? '?reveal=1' : leagueId ? `?league_id=${leagueId}` : ''}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok || !j.success) throw new Error(j.error || '讀取失敗'); if (alive) setData(j) })
      .catch((e) => { if (alive) setError(e.message || '讀取失敗') })
    return () => { alive = false }
  }, [id, leagueId, reveal])

  const s = data?.summary
  return (
    <ModalShell
      isOpen={Boolean(manager)} onClose={onClose} title={manager ? `${manager.name} 的聯盟與成績` : ''} maxWidth="max-w-4xl"
      footer={<div className="flex justify-end"><button type="button" onClick={onClose} className={MODAL_GHOST_BTN}>關閉</button></div>}
    >
      <div data-testid="manager-leagues">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!error && !data && <p className="text-sm text-slate-500">讀取中…</p>}
        {data && (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="manager-summary">
              {[
                ['參與聯盟', s.leagues, `進行中 ${s.active}・已結束 ${s.finished}`, 'from-cyan-500/15 to-sky-500/5 text-cyan-700 dark:text-cyan-300'],
                ['冠軍', s.champion, s.champion > 0 ? '🏆 拿過冠軍' : '尚未奪冠', 'from-amber-400/25 to-amber-300/5 text-amber-700 dark:text-amber-300'],
                ['前三名', s.top3, '含冠軍', 'from-emerald-500/15 to-emerald-400/5 text-emerald-700 dark:text-emerald-300'],
                ['已結束賽季', s.finished, '有最終名次', 'from-violet-500/15 to-violet-400/5 text-violet-700 dark:text-violet-300'],
              ].map(([k, v, sub, tone]) => (
                <div key={k} className={`rounded-2xl border border-slate-200 bg-gradient-to-br px-3.5 py-3 dark:border-white/10 ${tone}`}>
                  <div className="text-[11px] font-bold tracking-wide opacity-80">{k}</div>
                  <div className="mt-0.5 text-3xl font-black leading-none text-slate-900 dark:text-white">{v}</div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{sub}</div>
                </div>
              ))}
            </div>
            {data.by_scoring?.length > 0 && (
              <div className="mb-5" data-testid="manager-by-scoring">
                <div className="mb-1.5 flex items-baseline gap-2">
                  <span className="text-xs font-black text-slate-700 dark:text-slate-200">總成績（依計分方式）</span>
                  <span className="text-[11px] text-slate-400">不同計分方式的勝負不能直接相加</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  {data.by_scoring.map((t) => (
                    <div key={t.scoring_type} className="rounded-2xl border border-slate-200 border-l-4 border-l-cyan-500 bg-white/60 px-3.5 py-2.5 dark:border-white/10 dark:border-l-cyan-400 dark:bg-white/5">
                      <div className="text-xs font-bold text-cyan-700 dark:text-cyan-300">{shortType(t.scoring_type)}</div>
                      <div className="mt-0.5 whitespace-nowrap font-mono text-xl font-black text-slate-900 dark:text-white">{t.played ? `${t.wins}-${t.losses}-${t.ties}` : '—'}</div>
                      <div className="whitespace-nowrap text-[11px] text-slate-500"><span className="font-semibold">W-L-T</span>・{t.leagues} 個聯盟・冠軍 {t.champion} 次</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {data.leagues.length === 0 ? (
              <p className="text-sm text-slate-500">這位玩家還沒有參與任何聯盟。</p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/10">
                <table className="w-full whitespace-nowrap text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-[11px] font-bold text-slate-500 dark:bg-white/5">
                      <th className="px-3 py-2">聯盟</th><th className="px-2">賽季</th><th className="px-2">計分方式</th><th className="px-2">狀態</th><th className="px-2">隊名</th><th className="px-2 text-center">W-L-T</th><th className="px-3 text-center">排名</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {data.leagues.map((l, i) => (
                      <tr key={l.league_id || `m${i}`} data-testid="manager-league-row">
                        <td className={`max-w-[11rem] truncate px-3 py-2 font-bold ${l.masked ? 'tracking-widest text-slate-400' : 'text-slate-900 dark:text-white'}`} title={l.masked ? '目前聯盟以外的聯盟名稱不顯示' : l.league_name}>{l.league_name}</td>
                        <td className="px-2 text-slate-600 dark:text-slate-300">{l.season || '—'}</td>
                        <td className="px-2 text-slate-600 dark:text-slate-300">{shortType(l.scoring_type)}</td>
                        <td className="px-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${l.status === 'finished' ? 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>{STATUS_LABELS[l.status] || l.status}</span></td>
                        <td className="max-w-[8rem] truncate px-2 text-slate-600 dark:text-slate-300">{l.team_name || '—'}</td>
                        <td className="px-2 text-center font-mono font-semibold text-slate-800 dark:text-slate-100">{l.wins == null ? '—' : `${l.wins}-${l.losses}-${l.ties}`}</td>
                        <td className="px-3 text-center">{l.status === 'finished' ? <b className={l.final_rank === 1 ? 'text-amber-600 dark:text-amber-300' : ''}>{rankText(l.final_rank)}</b> : <span className="text-slate-500">{l.rank == null ? '—' : `目前第 ${l.rank} 名`}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-400">W-L-T ＝ 勝-敗-和，為各聯盟例行賽累計；為保護隱私，目前聯盟以外的聯盟名稱以 ＊ 遮住（仍計入成績）；已結束的聯盟排名取最終名次。未產生對戰的聯盟顯示「—」。</p>
          </>
        )}
      </div>
    </ModalShell>
  )
}
