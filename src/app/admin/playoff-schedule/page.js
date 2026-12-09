'use client'

import Dropdown from '@/components/Dropdown'
import { useEffect, useMemo, useState } from 'react'
import { formatStatDisplayValue } from '@/lib/statDisplayFormat';

function fmtDate(value) {
  if (!value) return '-'
  return new Date(value).toLocaleDateString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

function fmtDateTime(value) {
  if (!value) return '-'
  return new Date(value).toLocaleString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function RowBadge({ children, tone = 'slate' }) {
  const palette = {
    slate: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/10 dark:text-slate-300 dark:border-white/10',
    blue: 'bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    purple: 'bg-cyan-100 text-cyan-700 border-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30',
    emerald: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    amber: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  }

  return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${palette[tone] || palette.slate}`}>{children}</span>
}

function StandingsTable({ title, rows, emptyText, tone }) {
  return (
    <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between gap-3">
        <h3 className="text-sm font-black uppercase tracking-[0.18em] text-slate-700 dark:text-slate-200">{title}</h3>
        <RowBadge tone={tone}>{rows.length}</RowBadge>
      </div>
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-slate-400 dark:text-slate-500 text-sm">{emptyText}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[11px] tracking-[0.16em]">
              <tr>
                <th className="px-4 py-3 text-left">名次</th>
                <th className="px-4 py-3 text-left">暱稱</th>
                <th className="px-4 py-3 text-left">W-L-T</th>
                <th className="px-4 py-3 text-left">勝率</th>
                <th className="px-4 py-3 text-left">連勝／連敗</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {rows.map((row) => (
                <tr key={`${row.league_id}-${row.manager_id}-${row.rank}`} className="hover:bg-slate-50 dark:hover:bg-white/5">
                  <td className="px-4 py-3 font-black text-slate-700 dark:text-slate-200">{row.rank ?? '-'}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{row.nickname || '-'}</div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono truncate max-w-[220px]">{row.manager_id}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{row.record_display || `${row.wins ?? 0}-${row.losses ?? 0}-${row.ties ?? 0}`}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{row.win_pct ?? '-'}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{row.streak || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function MatchupsTable({ rows }) {
  return (
    <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between gap-3">
        <h3 className="text-sm font-black uppercase tracking-[0.18em] text-slate-700 dark:text-slate-200">聯盟對戰</h3>
        <RowBadge tone="purple">{rows.length}</RowBadge>
      </div>
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-slate-400 dark:text-slate-500 text-sm">還沒有對戰資料。</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[11px] tracking-[0.16em]">
              <tr>
                <th className="px-4 py-3 text-left">週次</th>
                <th className="px-4 py-3 text-left">類型</th>
                <th className="px-4 py-3 text-left">A</th>
                <th className="px-4 py-3 text-left">B</th>
                <th className="px-4 py-3 text-left">勝者</th>
                <th className="px-4 py-3 text-left">比分</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">W{row.week_number}</td>
                  <td className="px-4 py-3">
                    <RowBadge tone={row.week_type === 'playoffs' ? 'purple' : 'blue'}>{row.week_type}</RowBadge>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{row.manager_id_a || '-'}</td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{row.manager_id_b || '-'}</td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{row.winner_manager_id || '-'}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{Number(row.score_a ?? 0).toFixed(1)} - {Number(row.score_b ?? 0).toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function PlayoffMatchupsPanel({ rows, members, standings, liveStandings, seedSource }) {
  const visibleRows = rows.filter((row) => row.week_type === 'playoffs')
  const rankingRows = seedSource === 'live' ? liveStandings : standings

  const memberLookup = useMemo(() => {
    const map = new Map()

    ;(members || []).forEach((member) => {
      map.set(String(member.manager_id), {
        nickname: member.nickname || '-',
        role: member.role || '-',
      })
    })

    return map
  }, [members])

  const rankingLookup = useMemo(() => {
    const map = new Map()

    ;(rankingRows || []).forEach((row) => {
      map.set(String(row.manager_id), {
        rank: row.rank ?? '-',
        record: row.record_display || `${row.wins ?? 0}-${row.losses ?? 0}-${row.ties ?? 0}`,
        winPct: row.win_pct ?? '-',
      })
    })

    return map
  }, [rankingRows])

  const getManagerCard = (managerId) => {
    const member = memberLookup.get(String(managerId)) || {}
    const rank = rankingLookup.get(String(managerId)) || {}

    return {
      nickname: member.nickname || 'BYE',
      role: member.role || '-',
      rank: rank.rank,
      record: rank.record,
      winPct: rank.winPct,
    }
  }

  if (visibleRows.length === 0) {
    return (
      <div className="bg-white/90 dark:bg-slate-900/70 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="bg-slate-50 dark:bg-white/5 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black uppercase tracking-[0.18em] text-slate-700 dark:text-slate-200">季後賽對戰</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">季後賽對戰卡片</p>
          </div>
          <RowBadge tone="purple">0</RowBadge>
        </div>
        <div className="px-5 py-10 text-center text-slate-400 dark:text-slate-500 text-sm">還沒有季後賽對戰。</div>
      </div>
    )
  }

  return (
    <div className="bg-white/90 dark:bg-slate-900/70 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="bg-slate-50 dark:bg-white/5 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black uppercase tracking-[0.18em] text-slate-700 dark:text-slate-200">季後賽對戰</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">以 nickname / rank / record 呈現的季後賽對戰卡片</p>
        </div>
        <RowBadge tone="purple">{visibleRows.length}</RowBadge>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {visibleRows.map((row) => {
          const managerA = getManagerCard(row.manager_id_a)
          const managerB = row.manager_id_b ? getManagerCard(row.manager_id_b) : null
          const isBye = row.matchup_type === 'bye' || managerA.nickname === 'BYE'

          return (
            <div key={row.id} className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70 shadow-[0_12px_30px_rgba(15,23,42,0.06)] overflow-hidden">
              <div className="bg-white/90 dark:bg-slate-900/70 px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="text-[10px] font-black uppercase tracking-[0.2em] text-white/55">Week {row.week_number}</div>
                  <div className="mt-1 text-lg font-black text-white">{row.matchup_label || row.matchup_type || 'playoff'}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <RowBadge tone={row.week_type === 'playoffs' ? 'purple' : 'blue'}>{row.week_type}</RowBadge>
                  <RowBadge tone={isBye ? 'amber' : 'emerald'}>{isBye ? 'bye' : 'match'}</RowBadge>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-0 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-white/5">
                <div className="p-4 sm:p-5 bg-white/90 dark:bg-slate-900/70">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">種子 {row.left_seed ?? '-'}</div>
                      <div className="mt-1 text-lg font-black text-slate-900 dark:text-white truncate">{managerA.nickname}</div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">名次 #{managerA.rank} · {managerA.record}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">比分</div>
                      <div className="mt-1 text-2xl font-black text-cyan-600 dark:text-cyan-300 tabular-nums">{Number(row.score_a ?? 0).toFixed(1)}</div>
                    </div>
                  </div>
                </div>

                <div className="p-4 sm:p-5 bg-slate-50 dark:bg-white/5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">種子 {row.right_seed ?? (isBye ? '輪空' : '-')}</div>
                      <div className="mt-1 text-lg font-black text-slate-900 dark:text-white truncate">{isBye ? 'BYE' : managerB?.nickname || '待定'}</div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{isBye ? '自動晉級' : `名次 #${managerB?.rank ?? '-' } · ${managerB?.record ?? '-'}`}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">比分</div>
                      <div className="mt-1 text-2xl font-black text-cyan-600 dark:text-cyan-300 tabular-nums">{isBye ? '—' : Number(row.score_b ?? 0).toFixed(1)}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="font-mono">勝者：{row.winner_manager_id ? (memberLookup.get(String(row.winner_manager_id))?.nickname || row.winner_manager_id) : '待定'}</div>
                <div>{fmtDate(row.start_date)} - {fmtDate(row.end_date)}</div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DraftPreviewTable({ rows, members, onRowChange }) {
  const memberOptions = members.map((member) => ({
    value: member.manager_id,
    label: member.nickname || 'Unnamed',
  }))

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[11px] tracking-[0.16em]">
          <tr>
            <th className="px-4 py-3 text-left">週次</th>
            <th className="px-4 py-3 text-left">輪次</th>
            <th className="px-4 py-3 text-left">左側種子</th>
            <th className="px-4 py-3 text-left">玩家 A</th>
            <th className="px-4 py-3 text-left">右側種子</th>
            <th className="px-4 py-3 text-left">玩家 B</th>
            <th className="px-4 py-3 text-left">比分</th>
            <th className="px-4 py-3 text-left">勝者</th>
            <th className="px-4 py-3 text-left">平手</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-white/5 bg-white/90 dark:bg-slate-900/70">
          {rows.map((row, index) => (
            <tr key={row.rowKey || `${row.week_number}-${index}`} className="align-top hover:bg-slate-50 dark:hover:bg-white/5">
              <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                <div>W{row.week_number}</div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">{fmtDate(row.start_date)} - {fmtDate(row.end_date)}</div>
              </td>
              <td className="px-4 py-3">
                <RowBadge tone={row.matchup_type === 'bye' ? 'amber' : 'purple'}>{row.matchup_label || row.matchup_type || 'match'}</RowBadge>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 font-mono">{row.rowKey || `row-${index + 1}`}</div>
              </td>
              <td className="px-4 py-3 font-black text-slate-700 dark:text-slate-200 whitespace-nowrap">#{row.left_seed ?? '-'}</td>
              <td className="px-4 py-3 min-w-[240px]">
                {row.left_nickname === 'BYE' ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-white/5 px-3 py-2 text-slate-500 dark:text-slate-400 text-sm">輪空</div>
                ) : (
                  <>
                    <Dropdown
                      value={row.manager_id_a || ''}
                      onChange={(e) => onRowChange(index, 'manager_id_a', e.target.value)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white ${!row.manager_id_a ? 'border-amber-400 bg-amber-50 dark:bg-amber-500/15 text-slate-900 dark:text-white focus:border-amber-500' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white focus:border-cyan-500'}`}
                    >
                      <option value="">選擇玩家</option>
                      {memberOptions.map((member) => (
                        <option key={member.value} value={member.value}>{member.label}</option>
                      ))}
                    </Dropdown>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 font-mono break-all">{row.left_nickname || '-'}</div>
                  </>
                )}
              </td>
              <td className="px-4 py-3 font-black text-slate-700 dark:text-slate-200 whitespace-nowrap">#{row.right_seed ?? '-'}</td>
              <td className="px-4 py-3 min-w-[240px]">
                {row.matchup_type === 'bye' || row.left_nickname === 'BYE' ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-white/5 px-3 py-2 text-slate-500 dark:text-slate-400 text-sm">輪空</div>
                ) : (
                  <>
                    <Dropdown
                      value={row.manager_id_b || ''}
                      onChange={(e) => onRowChange(index, 'manager_id_b', e.target.value)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white ${!row.manager_id_b ? 'border-amber-400 bg-amber-50 dark:bg-amber-500/15 text-slate-900 dark:text-white focus:border-amber-500' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white focus:border-cyan-500'}`}
                    >
                      <option value="">選擇玩家</option>
                      {memberOptions.map((member) => (
                        <option key={member.value} value={member.value}>{member.label}</option>
                      ))}
                    </Dropdown>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 font-mono break-all">{row.right_nickname || '-'}</div>
                  </>
                )}
              </td>
              <td className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.1"
                    value={row.score_a ?? 0}
                    onChange={(e) => onRowChange(index, 'score_a', e.target.value)}
                    className="w-20 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                  />
                  <span className="text-slate-400 dark:text-slate-500 font-black">-</span>
                  <input
                    type="number"
                    step="0.1"
                    value={row.score_b ?? 0}
                    onChange={(e) => onRowChange(index, 'score_b', e.target.value)}
                    className="w-20 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </td>
              <td className="px-4 py-3 min-w-[220px]">
                {row.matchup_type === 'bye' || row.left_nickname === 'BYE' ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-white/5 px-3 py-2 text-slate-500 dark:text-slate-400 text-sm">自動判定勝者</div>
                ) : (
                  <Dropdown
                    value={row.winner_manager_id || ''}
                    onChange={(e) => onRowChange(index, 'winner_manager_id', e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="">自動／無</option>
                    {row.manager_id_a ? <option value={row.manager_id_a}>{row.left_nickname || row.manager_id_a}</option> : null}
                    {row.manager_id_b ? <option value={row.manager_id_b}>{row.right_nickname || row.manager_id_b}</option> : null}
                  </Dropdown>
                )}
              </td>
              <td className="px-4 py-3">
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={Boolean(row.is_tie)}
                    onChange={(e) => onRowChange(index, 'is_tie', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-cyan-600 dark:text-cyan-300 focus:ring-cyan-500/60 bg-white dark:bg-slate-800/60"
                  />
                  <span className="text-sm">{row.tie_categories_count ?? 0}</span>
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AdminPlayoffSchedulePage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(null)
  const [leagues, setLeagues] = useState([])
  const [selectedLeagueId, setSelectedLeagueId] = useState('')
  const [league, setLeague] = useState(null)
  const [members, setMembers] = useState([])
  const [schedule, setSchedule] = useState([])
  const [standings, setStandings] = useState([])
  const [liveStandings, setLiveStandings] = useState([])
  const [matchups, setMatchups] = useState([])
  const [playoffWeeks, setPlayoffWeeks] = useState([])
  const [seedSource, setSeedSource] = useState('final')
  const [selectedWeekNumber, setSelectedWeekNumber] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [draftRows, setDraftRows] = useState([])
  const [playoffSeeds, setPlayoffSeeds] = useState([])
  const [editingSeeds, setEditingSeeds] = useState(false)
  const [eliminated, setEliminated] = useState([])
  const [editingEliminated, setEditingEliminated] = useState(false)
  const [finalStandings, setFinalStandings] = useState([])
  const [editingFinalStandings, setEditingFinalStandings] = useState(false)
  const [missingPlayoffScheduleWarning, setMissingPlayoffScheduleWarning] = useState(false)
  const [missingSeedsWarning, setMissingSeedsWarning] = useState(false)
  const [missingEliminatedWarning, setMissingEliminatedWarning] = useState(false)

  useEffect(() => {
    if (!notice) return

    const timer = setTimeout(() => setNotice(null), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const loadLeagues = async () => {
      setLoading(true)
      setError('')
      try {
        const res = await fetch('/api/admin/playoff-schedule')
        const data = await res.json()
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || '載入聯盟失敗')
        }
        setLeagues(data.leagues || [])
        if ((data.leagues || []).length > 0) {
          setSelectedLeagueId((prev) => prev || data.leagues[0].league_id)
        }
      } catch (err) {
        console.error('Failed to load playoff leagues:', err)
        setError(err.message || '載入聯盟失敗')
      } finally {
        setLoading(false)
      }
    }

    loadLeagues()
  }, [])

  useEffect(() => {
    if (!selectedLeagueId) return

    const loadLeague = async () => {
      setLoading(true)
      setError('')
      setNotice(null)
      try {
        const res = await fetch(`/api/admin/playoff-schedule?leagueId=${encodeURIComponent(selectedLeagueId)}`)
        const data = await res.json()
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || '載入聯盟資料失敗')
        }

        setLeague(data.league || null)
        setMembers(data.members || [])
        setSchedule(data.schedule || [])
        setStandings(data.standings || [])
        setLiveStandings(data.liveStandings || [])
        setMatchups(data.matchups || [])
        setPlayoffWeeks(data.playoffWeeks || [])
        setPlayoffSeeds(data.playoffSeeds || [])
        setEliminated(data.eliminated || [])
        setFinalStandings(data.finalStandings || [])

        // 檢查是否有缺失的季後賽賽程
        const today = new Date()
        const threeDaysBefore = new Date(today.getTime() - 3 * 24 * 60 * 60 * 1000)
        const threeDaysAfter = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000)

        const playoffWeeksInRange = (data.playoffWeeks || []).filter(week => {
          const weekStart = new Date(week.week_start)
          const weekEnd = new Date(week.week_end)
          return weekStart <= threeDaysAfter && weekEnd >= threeDaysBefore
        })

        const hasMissingSchedule = playoffWeeksInRange.some(week => {
          const weekMatchups = (data.matchups || []).filter(m => m.week_number === week.week_number)
          return weekMatchups.length === 0
        })

        setMissingPlayoffScheduleWarning(hasMissingSchedule)

        // 檢查是否有seed設定
        setMissingSeedsWarning(!data.playoffSeeds || data.playoffSeeds.length === 0)

        // 檢查是否有eliminated設定（如果聯盟有季後賽設定）
        const hasPlayoffs = data.league?.playoffs && data.league.playoffs !== '-' && data.league.playoffs !== ''
        const missingEliminatedWarning = hasPlayoffs && (!data.eliminated || data.eliminated.length === 0)
        setMissingEliminatedWarning(missingEliminatedWarning)

        const firstPlayoffWeek = (data.playoffWeeks || [])[0]?.week_number || ''
        setSelectedWeekNumber((prev) => {
          const hasPrev = (data.playoffWeeks || []).some((week) => String(week.week_number) === String(prev))
          return hasPrev ? prev : String(firstPlayoffWeek || '')
        })

        setSeedSource((data.liveStandings || []).length > 0 ? 'live' : 'final')
      } catch (err) {
        console.error('Failed to load league data:', err)
        setError(err.message || '載入聯盟資料失敗')
      } finally {
        setLoading(false)
      }
    }

    loadLeague()
  }, [selectedLeagueId])

  useEffect(() => {
    if (!league?.league_id || league.league_id !== selectedLeagueId || !selectedWeekNumber) {
      setDraftRows([])
      return
    }

    const loadPreview = async () => {
      setPreviewLoading(true)
      setNotice(null)
      try {
        const params = new URLSearchParams({
          leagueId: selectedLeagueId,
          targetWeekNumber: String(selectedWeekNumber),
          seedSource,
        })

        const res = await fetch(`/api/admin/playoff-schedule?${params.toString()}`)
        const data = await res.json()
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || '載入預覽失敗')
        }

        setDraftRows((data.preview || []).map((row) => ({
          ...row,
          score_a: row.score_a ?? 0,
          score_b: row.score_b ?? 0,
          winner_manager_id: row.winner_manager_id ?? '',
        })))
      } catch (err) {
        console.error('Failed to load playoff preview:', err)
        setNotice({ type: 'error', title: '預覽失敗', detail: err.message || '載入預覽失敗' })
        setDraftRows([])
      } finally {
        setPreviewLoading(false)
      }
    }

    loadPreview()
  }, [league?.league_id, selectedLeagueId, selectedWeekNumber, seedSource])

  const selectedPlayoffWeek = useMemo(
    () => playoffWeeks.find((week) => Number(week.week_number) === Number(selectedWeekNumber)) || null,
    [playoffWeeks, selectedWeekNumber],
  )

  const handleRowChange = (index, field, value) => {
    setDraftRows((prev) => prev.map((row, rowIndex) => {
      if (rowIndex !== index) return row

      let nextValue = value
      if (field === 'score_a' || field === 'score_b' || field === 'tie_categories_count') {
        nextValue = value === '' ? 0 : Number(value)
      } else if (field === 'is_tie') {
        nextValue = Boolean(value)
      }

      return {
        ...row,
        [field]: nextValue,
      }
    }))
  }

  const handleInsert = async () => {
    if (!league || !selectedPlayoffWeek) return

    // 驗證所有非 bye 比賽都必須選擇 manager
    const incompleteRows = draftRows.filter((row) => {
      if (row.matchup_type === 'bye') return false
      // 如果 left_nickname 是 BYE，則視為 bye 比賽，不需要選擇 manager_b
      if (row.left_nickname === 'BYE') return false
      return !row.manager_id_a || !row.manager_id_b
    })

    if (incompleteRows.length > 0) {
      setNotice({
        type: 'error',
        title: '選擇未完成',
        detail: `請為所有比賽選擇 Manager A 和 Manager B（${incompleteRows.length} 筆未完成）`,
      })
      return
    }

    setSaving(true)
    setError('')
    setNotice(null)

    try {
      const res = await fetch('/api/admin/playoff-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leagueId: league.league_id,
          targetWeekNumber: Number(selectedPlayoffWeek.week_number),
          seedSource,
          rows: draftRows,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || '寫入季後賽資料失敗')
      }

      setNotice({
        type: 'success',
        title: '已寫入',
        detail: `已寫入 W${selectedPlayoffWeek.week_number} 的季後賽賽程，共 ${data.inserted?.length || 0} 筆。`,
      })

      const refreshRes = await fetch(`/api/admin/playoff-schedule?leagueId=${encodeURIComponent(league.league_id)}`)
      const refreshData = await refreshRes.json()
      if (refreshRes.ok && refreshData?.success) {
        setMatchups(refreshData.matchups || [])
        setSchedule(refreshData.schedule || [])
        setStandings(refreshData.standings || [])
        setLiveStandings(refreshData.liveStandings || [])
        setPlayoffWeeks(refreshData.playoffWeeks || [])
      }
    } catch (err) {
      console.error('Failed to insert playoff schedule:', err)
      setNotice({
        type: 'error',
        title: '寫入失敗',
        detail: err.message || '寫入季後賽賽程失敗',
      })
    } finally {
      setSaving(false)
    }
  }

  if (loading && leagues.length === 0) {
    return <div className="flex items-center justify-center text-slate-600 min-h-[60vh]">載入中…</div>
  }

  return (
    <div className="py-8">
      {notice ? (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-slate-950/80 backdrop-blur-md px-4">
          <div className={`w-full max-w-xl rounded-[2rem] border p-6 sm:p-8 shadow-2xl ${notice.type === 'success' ? 'border-emerald-300 dark:border-emerald-500/30 bg-emerald-500/15' : 'border-red-300 dark:border-red-500/30 bg-red-500/15'}`}>
            <div className="flex items-start gap-4">
              <div className={`flex h-12 w-12 items-center justify-center rounded-2xl ${notice.type === 'success' ? 'bg-emerald-500/20 text-emerald-200' : 'bg-red-500/20 text-red-200'}`}>
                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  {notice.type === 'success' ? (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                  ) : (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 8v4m0 4h.01M10.29 3.86l-7.2 12.46A2 2 0 004.83 19h14.34a2 2 0 001.74-2.68l-7.2-12.46a2 2 0 00-3.42 0z" />
                  )}
                </svg>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-black uppercase tracking-[0.22em] text-white/60">
                  {notice.type === 'success' ? '成功' : '錯誤'}
                </div>
                <div className="mt-2 text-2xl font-black text-white">{notice.title}</div>
                <div className="mt-2 text-sm sm:text-base text-white/80 leading-relaxed">{notice.detail}</div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="bg-white/90 backdrop-blur rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 sm:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-cyan-200 dark:border-cyan-500/30 bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-xs font-black uppercase tracking-[0.2em] mb-3">
                季後賽賽程管理
              </div>
              <h1 className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white">季後賽賽程插入</h1>
              <p className="mt-2 text-slate-600 dark:text-slate-300 max-w-3xl">
                選擇聯盟後，可檢視聯盟設定、結算戰績、即時戰績、聯盟成員、賽程與現有對戰資料，並將指定輪次的季後賽賽程寫入 league_matchups。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 min-w-[320px] lg:min-w-[520px]">
              <label className="block">
                <span className="block text-xs font-black uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400 mb-2">聯盟</span>
                <Dropdown
                  value={selectedLeagueId}
                  onChange={(e) => setSelectedLeagueId(e.target.value)}
                  className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-4 py-3 text-sm text-slate-900 dark:text-white shadow-sm focus:border-cyan-500 focus:outline-none"
                >
                  {leagues.map((item) => (
                    <option key={item.league_id} value={item.league_id}>
                      {item.league_name}
                    </option>
                  ))}
                </Dropdown>
              </label>

              <label className="block">
                <span className="block text-xs font-black uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400 mb-2">種子來源</span>
                <Dropdown
                  value={seedSource}
                  onChange={(e) => setSeedSource(e.target.value)}
                  className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-4 py-3 text-sm text-slate-900 dark:text-white shadow-sm focus:border-cyan-500 focus:outline-none"
                >
                  <option value="final">結算戰績</option>
                  <option value="live">即時戰績</option>
                </Dropdown>
              </label>

              <label className="block">
                <span className="block text-xs font-black uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400 mb-2">季後賽週次</span>
                <Dropdown
                  value={selectedWeekNumber}
                  onChange={(e) => setSelectedWeekNumber(e.target.value)}
                  className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-4 py-3 text-sm text-slate-900 dark:text-white shadow-sm focus:border-cyan-500 focus:outline-none"
                >
                  <option value="">選擇</option>
                  {playoffWeeks.map((week) => (
                    <option key={week.id} value={week.week_number}>
                      W{week.week_number} {week.week_label ? `- ${week.week_label}` : ''}
                    </option>
                  ))}
                </Dropdown>
              </label>
            </div>
          </div>

        </div>

        {!league ? (
          <div className="bg-white/90 dark:bg-slate-900/70 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm p-8 text-slate-500 dark:text-slate-400 backdrop-blur">
            找不到聯盟資料。
          </div>
        ) : (
          <>
            {(missingPlayoffScheduleWarning || missingSeedsWarning || missingEliminatedWarning) && (
              <div className="mb-4 space-y-2">
                {missingPlayoffScheduleWarning && (
                  <div className="bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 rounded-xl p-3 flex items-start gap-3">
                    <svg className="h-5 w-5 text-red-600 dark:text-red-300 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <div className="flex-1">
                      <div className="text-sm font-black text-red-800 dark:text-red-300">季後賽賽程缺失警告</div>
                      <div className="text-xs text-red-700 dark:text-red-300 mt-1">前後3天內有尚未登錄的季後賽賽程，請立即處理。</div>
                    </div>
                  </div>
                )}
                {missingSeedsWarning && (
                  <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 rounded-xl p-3 flex items-start gap-3">
                    <svg className="h-5 w-5 text-amber-600 dark:text-amber-300 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <div className="flex-1">
                      <div className="text-sm font-black text-amber-800 dark:text-amber-300">Seed 設定缺失警告</div>
                      <div className="text-xs text-amber-700 dark:text-amber-300 mt-1">該聯盟尚未設定任何 playoff seeds，請設定後再插入賽程。</div>
                    </div>
                  </div>
                )}
                {missingEliminatedWarning && (
                  <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 rounded-xl p-3 flex items-start gap-3">
                    <svg className="h-5 w-5 text-amber-600 dark:text-amber-300 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <div className="flex-1">
                      <div className="text-sm font-black text-amber-800 dark:text-amber-300">Eliminated 設定缺失警告</div>
                      <div className="text-xs text-amber-700 dark:text-amber-300 mt-1">該聯盟尚未設定任何 eliminated 狀態，請設定後再插入賽程。</div>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 mb-4">
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 backdrop-blur">
                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">聯盟</div>
                <div className="mt-1 text-sm font-black text-slate-900 dark:text-white truncate">{league.league_name}</div>
              </div>
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 backdrop-blur">
                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">季後賽</div>
                <div className="mt-1 text-sm font-black text-slate-900 dark:text-white">{league.playoffs || '-'}</div>
              </div>
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 backdrop-blur">
                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">重新排種</div>
                <div className="mt-1 text-sm font-black text-slate-900 dark:text-white">{league.playoff_reseeding || '-'}</div>
              </div>
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 backdrop-blur">
                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">成員</div>
                <div className="mt-1 text-sm font-black text-slate-900 dark:text-white">{members.length}</div>
              </div>
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 backdrop-blur">
                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">種子</div>
                <div className="mt-1 text-sm font-black text-slate-900 dark:text-white">{playoffSeeds.length || '-'}</div>
              </div>
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 backdrop-blur">
                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">賽程</div>
                <div className="mt-1 text-sm font-black text-slate-900 dark:text-white">{schedule.length}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">結算戰績</h3>
                  <RowBadge tone="emerald">{standings.length}</RowBadge>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-[0.14em]">
                      <tr>
                        <th className="px-3 py-2 text-left">名次</th>
                        <th className="px-3 py-2 text-left">暱稱</th>
                        <th className="px-3 py-2 text-right">W-L</th>
                        <th className="px-3 py-2 text-right">勝率</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {standings.slice(0, 8).map((row) => (
                        <tr key={row.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                          <td className="px-3 py-2 font-black text-slate-900 dark:text-white">{row.rank}</td>
                          <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{row.nickname}</td>
                          <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-200">{row.wins}-{row.losses}</td>
                          <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-200">{formatStatDisplayValue(row.win_pct ?? 0, 'WIN%')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">即時戰績</h3>
                  <RowBadge tone="amber">{liveStandings.length}</RowBadge>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-[0.14em]">
                      <tr>
                        <th className="px-3 py-2 text-left">名次</th>
                        <th className="px-3 py-2 text-left">暱稱</th>
                        <th className="px-3 py-2 text-right">W-L</th>
                        <th className="px-3 py-2 text-right">勝率</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {liveStandings.slice(0, 8).map((row) => (
                        <tr key={row.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                          <td className="px-3 py-2 font-black text-slate-900 dark:text-white">{row.rank}</td>
                          <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{row.nickname}</td>
                          <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-200">{row.wins}-{row.losses}</td>
                          <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-200">{formatStatDisplayValue(row.win_pct ?? 0, 'WIN%')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 mb-4">
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">季後賽種子</h3>
                  <div className="flex items-center gap-2">
                    <RowBadge tone={playoffSeeds.length > 0 ? 'emerald' : 'amber'}>{playoffSeeds.length}</RowBadge>
                    <button
                      onClick={() => setEditingSeeds(!editingSeeds)}
                      className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-300 transition-colors"
                    >
                      {editingSeeds ? '取消' : '編輯'}
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-[0.14em]">
                      <tr>
                        <th className="px-3 py-2 text-left">種子</th>
                        <th className="px-3 py-2 text-left">暱稱</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {editingSeeds ? (
                        members.map((member) => {
                          const currentSeed = playoffSeeds.find(s => s.manager_id === member.manager_id)?.seed
                          return (
                            <tr key={member.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="1"
                                  max={members.length}
                                  value={currentSeed || ''}
                                  onChange={(e) => {
                                    const newSeed = e.target.value ? Number(e.target.value) : null
                                    setPlayoffSeeds(prev => {
                                      const filtered = prev.filter(s => s.manager_id !== member.manager_id)
                                      if (newSeed !== null && newSeed !== '') {
                                        filtered.push({ manager_id: member.manager_id, seed: newSeed })
                                      }
                                      return filtered.sort((a, b) => a.seed - b.seed)
                                    })
                                  }}
                                  className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70 px-2 py-1 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                                />
                              </td>
                              <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member.nickname || '-'}</td>
                            </tr>
                          )
                        })
                      ) : (
                        playoffSeeds.length > 0 ? (
                          playoffSeeds.map((seed) => {
                            const member = members.find(m => m.manager_id === seed.manager_id)
                            return (
                              <tr key={seed.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                <td className="px-3 py-2 font-black text-slate-900 dark:text-white">#{seed.seed}</td>
                                <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member?.nickname || 'Unknown'}</td>
                              </tr>
                            )
                          })
                        ) : (
                          <tr>
                            <td colSpan={2} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400 text-xs">
                              尚未自訂種子，使用戰績排名順序。
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
                {editingSeeds && (
                  <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex justify-end gap-2">
                    <button
                      onClick={() => setEditingSeeds(false)}
                      className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70 text-xs font-black text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
                    >
                      取消
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const validSeeds = playoffSeeds.filter(s => s.manager_id && s.seed)
                          const res = await fetch('/api/admin/playoff-seeds', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              leagueId: selectedLeagueId,
                              seeds: validSeeds,
                            }),
                          })
                          const data = await res.json()
                          if (!res.ok || !data?.success) {
                            throw new Error(data?.error || '儲存種子失敗')
                          }
                          setNotice({ type: 'success', title: '種子已儲存', detail: '季後賽種子已更新。' })
                          setEditingSeeds(false)
                        } catch (err) {
                          setNotice({ type: 'error', title: '儲存失敗', detail: err.message })
                        }
                      }}
                      className="px-3 py-1 rounded-lg bg-cyan-600 text-white text-xs font-black hover:bg-cyan-500 transition-colors dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
                    >
                      儲存種子
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">已淘汰</h3>
                  <div className="flex items-center gap-2">
                    <RowBadge tone={eliminated.length > 0 ? 'red' : 'amber'}>{eliminated.length}</RowBadge>
                    <button
                      onClick={() => setEditingEliminated(!editingEliminated)}
                      className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-300 transition-colors"
                    >
                      {editingEliminated ? '取消' : '編輯'}
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-[0.14em]">
                      <tr>
                        <th className="px-3 py-2 text-left">狀態</th>
                        <th className="px-3 py-2 text-left">暱稱</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {editingEliminated ? (
                        members.map((member) => {
                          const isEliminated = eliminated.some(e => e.manager_id === member.manager_id)
                          return (
                            <tr key={member.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                              <td className="px-3 py-2">
                                <input
                                  type="checkbox"
                                  checked={isEliminated}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setEliminated(prev => [...prev, { manager_id: member.manager_id }])
                                    } else {
                                      setEliminated(prev => prev.filter(e => e.manager_id !== member.manager_id))
                                    }
                                  }}
                                  className="rounded border-slate-300 dark:border-slate-700 text-cyan-600 dark:text-cyan-300 focus:ring-cyan-500/60"
                                />
                              </td>
                              <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member.nickname || '-'}</td>
                            </tr>
                          )
                        })
                      ) : (
                        eliminated.length > 0 ? (
                          eliminated.map((elim) => {
                            const member = members.find(m => m.manager_id === elim.manager_id)
                            return (
                              <tr key={elim.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                <td className="px-3 py-2">
                                  <span className="inline-flex items-center rounded-full border border-red-400/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] text-red-200">
                                    已淘汰
                                  </span>
                                </td>
                                <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member?.nickname || 'Unknown'}</td>
                              </tr>
                            )
                          })
                        ) : (
                          <tr>
                            <td colSpan={2} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400 text-xs">
                              沒有已淘汰的玩家。
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
                {editingEliminated && (
                  <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex justify-end gap-2">
                    <button
                      onClick={() => setEditingEliminated(false)}
                      className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70 text-xs font-black text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
                    >
                      取消
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch('/api/admin/playoff-eliminated', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              leagueId: selectedLeagueId,
                              eliminated,
                            }),
                          })
                          const data = await res.json()
                          if (!res.ok || !data?.success) {
                            throw new Error(data?.error || '儲存淘汰名單失敗')
                          }
                          setNotice({ type: 'success', title: '淘汰名單已儲存', detail: '淘汰狀態已更新。' })
                          setEditingEliminated(false)
                        } catch (err) {
                          setNotice({ type: 'error', title: '儲存失敗', detail: err.message })
                        }
                      }}
                      className="px-3 py-1 rounded-lg bg-cyan-600 text-white text-xs font-black hover:bg-cyan-500 transition-colors dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
                    >
                      儲存
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">最終排名</h3>
                  <div className="flex items-center gap-2">
                    <RowBadge tone={finalStandings.length > 0 ? 'emerald' : 'amber'}>{finalStandings.length}</RowBadge>
                    <button
                      onClick={() => setEditingFinalStandings(!editingFinalStandings)}
                      className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-300 transition-colors"
                    >
                      {editingFinalStandings ? '取消' : '編輯'}
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-[0.14em]">
                      <tr>
                        <th className="px-3 py-2 text-left">名次</th>
                        <th className="px-3 py-2 text-left">暱稱</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {editingFinalStandings ? (
                        members.map((member) => {
                          const currentRank = finalStandings.find(s => s.manager_id === member.manager_id)?.rank
                          return (
                            <tr key={member.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="1"
                                  max={members.length}
                                  value={currentRank || ''}
                                  onChange={(e) => {
                                    const newRank = e.target.value ? Number(e.target.value) : null
                                    setFinalStandings(prev => {
                                      const filtered = prev.filter(s => s.manager_id !== member.manager_id)
                                      if (newRank !== null && newRank !== '') {
                                        filtered.push({ manager_id: member.manager_id, rank: newRank })
                                      }
                                      return filtered.sort((a, b) => a.rank - b.rank)
                                    })
                                  }}
                                  className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70 px-2 py-1 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                                />
                              </td>
                              <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member.nickname || '-'}</td>
                            </tr>
                          )
                        })
                      ) : (
                        finalStandings.length > 0 ? (
                          finalStandings.map((standing) => {
                            const member = members.find(m => m.manager_id === standing.manager_id)
                            return (
                              <tr key={standing.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                <td className="px-3 py-2 font-black text-slate-900 dark:text-white">#{standing.rank}</td>
                                <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member?.nickname || 'Unknown'}</td>
                              </tr>
                            )
                          })
                        ) : (
                          <tr>
                            <td colSpan={2} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400 text-xs">
                              尚未設定最終排名。
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
                {editingFinalStandings && (
                  <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex justify-end gap-2">
                    <button
                      onClick={() => setEditingFinalStandings(false)}
                      className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70 text-xs font-black text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
                    >
                      取消
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const validStandings = finalStandings.filter(s => s.manager_id && s.rank)
                          const res = await fetch('/api/admin/final-standings', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              leagueId: selectedLeagueId,
                              standings: validStandings,
                            }),
                          })
                          const data = await res.json()
                          if (!res.ok || !data?.success) {
                            throw new Error(data?.error || 'Failed to save final standings')
                          }
                          setNotice({ type: 'success', title: '最終排名已儲存', detail: '最終排名已更新。' })
                          setEditingFinalStandings(false)
                        } catch (err) {
                          setNotice({ type: 'error', title: '儲存失敗', detail: err.message })
                        }
                      }}
                      className="px-3 py-1 rounded-lg bg-cyan-600 text-white text-xs font-black hover:bg-cyan-500 transition-colors dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
                    >
                      儲存
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">聯盟成員</h3>
                  <RowBadge tone="blue">{members.length}</RowBadge>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-[0.14em]">
                      <tr>
                        <th className="px-3 py-2 text-left">暱稱</th>
                        <th className="px-3 py-2 text-left">角色</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {members.map((member) => (
                        <tr key={member.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                          <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{member.nickname || '-'}</td>
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-200">{member.role || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 flex items-center justify-between">
                  <h3 className="text-sm font-black uppercase tracking-[0.18em] text-slate-700 dark:text-slate-200">聯盟賽程</h3>
                  <RowBadge tone="blue">{schedule.length}</RowBadge>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400 uppercase text-[11px] tracking-[0.16em]">
                      <tr>
                        <th className="px-4 py-3 text-left">週次</th>
                        <th className="px-4 py-3 text-left">類型</th>
                        <th className="px-4 py-3 text-left">名稱</th>
                        <th className="px-4 py-3 text-left">開始</th>
                        <th className="px-4 py-3 text-left">結束</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {schedule.map((week) => (
                        <tr key={week.id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                          <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">W{week.week_number}</td>
                          <td className="px-4 py-3"><RowBadge tone={week.week_type === 'playoffs' ? 'purple' : 'blue'}>{week.week_type}</RowBadge></td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{week.week_label || '-'}</td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{fmtDate(week.week_start)}</td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{fmtDate(week.week_end)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <PlayoffMatchupsPanel
                rows={matchups}
                members={members}
                standings={standings}
                liveStandings={liveStandings}
                seedSource={seedSource}
              />
            </div>

            <div className="bg-white/90 dark:bg-slate-900/70 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 sm:p-8 space-y-5 backdrop-blur">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h2 className="text-xl font-black text-slate-900 dark:text-white">插入預覽</h2>
                  {league?.playoff_reseeding === 'Yes' && (
                    <span className="inline-flex items-center rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-cyan-700 dark:text-cyan-300">
                      重新排種
                    </span>
                  )}
                </div>
                <button
                  onClick={handleInsert}
                    disabled={!selectedPlayoffWeek || saving || draftRows.length === 0 || previewLoading}
                  className="px-5 py-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950 font-black text-sm tracking-wide shadow-lg shadow-cyan-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving ? '儲存中…' : '確認並寫入'}
                </button>
              </div>

              {selectedPlayoffWeek ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5 px-4 py-3 text-sm text-slate-700 dark:text-slate-200">
                  目標：W{selectedPlayoffWeek.week_number} {selectedPlayoffWeek.week_label ? `- ${selectedPlayoffWeek.week_label}` : ''}
                </div>
              ) : null}

              {previewLoading ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-white/5 px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                  載入預覽中…
                </div>
              ) : draftRows.length > 0 ? (
                <DraftPreviewTable rows={draftRows} members={members} onRowChange={handleRowChange} />
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-white/5 px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                  選擇聯盟與季後賽輪次後，這裡會顯示將要寫入 `league_matchups` 的預覽列。
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
