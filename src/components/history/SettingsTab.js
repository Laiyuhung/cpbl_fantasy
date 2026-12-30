'use client'
import { fieldLabel, optionLabel } from '@/components/leagueForm/labels'
import { SCORING_TYPE_LABELS } from '@/components/overview/shared'
import { Panel, fmtDay } from './ui'
import { draftOrderLabel } from '@/lib/shared/draftSequence'
import { manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'
import StatName from '@/components/StatName'

// 聯盟設定：當年的計分方式、計分項目、陣容、規則。（資料取自聯盟設定，賽季結束後不會再改）
const ROWS = [
  ['General', [['league_name', 'League Name'], ['scoring_type', 'Scoring Type'], ['max_teams', 'Max Teams'], ['draft_type', 'Draft Type'], ['draft_order_type', 'Draft Order Type'], ['live_draft_pick_time', 'Live Draft Pick Time'], ['start_scoring_on', 'Start Scoring On']]],
  ['異動與交易', [['trade_end_date', 'Trade Deadline'], ['max_acquisitions_per_week', 'Max Acquisitions per Week'], ['waiver_players_unfreeze_time', 'Waiver Players Time'], ['post_draft_players_unfreeze_time', 'Post Draft Waiver Time'], ['trade_review', 'Trade Review'], ['trade_reject_time', 'Trade Reject Time'], ['trade_reject_percentage', 'Trade Reject percentage needed']]],
  ['陣容限制', [['min_innings_pitched_per_week', 'Min Innings pitched per team per week'], ['foreigner_on_team_limit', 'Foreigner On Team Limit'], ['foreigner_active_limit', 'Foreigner Active Limit']]],
  ['季後賽', [['playoffs', 'Playoffs'], ['playoffs_start', 'Playoffs start'], ['playoff_tie_breaker', 'Playoff/ranking Tie-Breaker'], ['playoff_reseeding', 'Playoff Reseeding'], ['lock_eliminated_teams', 'Lock Eliminated Teams']]],
]
const GROUP_TITLE = { General: '基本設定' }

export default function SettingsTab({ data }) {
  const s = data.league.settings
  const weights = data.league.weights || []
  const isFp = s.scoring_type === 'Head-to-Head Fantasy Points'
  const value = (col, key) => {
    if (col === 'draft_order_type') return draftOrderLabel(s[col]) // 舊賽季沒有這個欄位＝S型
    const raw = s[col]
    if (raw === null || raw === undefined || raw === '') return '—'
    if (col === 'scoring_type') return `${SCORING_TYPE_LABELS[raw] || ''}（${raw}）`
    return String(optionLabel(key, raw))
  }
  const weightOf = (type, name) => weights.find((w) => w.category_type === type && w.category_name === name)?.weight
  const positions = Object.entries(s.roster_positions || {}).filter(([, n]) => Number(n) > 0)
  const catList = (cats, type) => (
    <div className="flex flex-wrap gap-1.5">
      {(cats || []).map((c) => (
        <span key={c} className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
          <StatName option={c} pitcher={type === "pitcher"} />{isFp && weightOf(type, c) !== undefined && <span className="ml-1 text-amber-600 dark:text-amber-300">×{Number(weightOf(type, c))}</span>}
        </span>
      ))}
    </div>
  )
  return (
    <div className="space-y-4" data-testid="settings-tab">
      <div className="grid gap-4 lg:grid-cols-2">
        {ROWS.map(([group, rows]) => (
          <Panel key={group} title={GROUP_TITLE[group] || group}>
            <dl className="divide-y divide-slate-100 dark:divide-white/5">
              {rows.map(([col, key]) => (
                <div key={col} className="flex items-start justify-between gap-4 px-4 py-2.5 text-sm sm:px-6">
                  <dt className="text-slate-500 dark:text-slate-400">{fieldLabel(key)}</dt>
                  <dd className="text-right font-bold text-slate-900 dark:text-white">{value(col, key)}</dd>
                </div>
              ))}
              {group === 'General' && s.live_draft_time && (
                <div className="flex items-start justify-between gap-4 px-4 py-2.5 text-sm sm:px-6"><dt className="text-slate-500 dark:text-slate-400">{fieldLabel('Live Draft Time')}</dt><dd className="text-right font-bold text-slate-900 dark:text-white">{fmtDay(s.live_draft_time)}</dd></div>
              )}
              {group === 'General' && s.draft_type === 'Manual Entry' && s.manual_draft_deadline && (
                <div className="flex items-start justify-between gap-4 px-4 py-2.5 text-sm sm:px-6"><dt className="text-slate-500 dark:text-slate-400">{fieldLabel('Manual Draft Deadline')}</dt><dd className="text-right font-bold text-slate-900 dark:text-white">{manualDeadlineFromIso(s.manual_draft_deadline)}</dd></div>
              )}
            </dl>
          </Panel>
        ))}
      </div>
      <Panel title="計分項目" description={isFp ? '積分制：各項目乘上權重（×數字）後加總' : '每個項目各比一次，贏的項目越多越好'}>
        <div className="space-y-4 px-4 py-4 sm:px-6">
          <div><div className="mb-1.5 text-xs font-black tracking-wider text-slate-500 dark:text-slate-400">打擊</div>{catList(s.batter_stat_categories, 'batter')}</div>
          <div><div className="mb-1.5 text-xs font-black tracking-wider text-slate-500 dark:text-slate-400">投球</div>{catList(s.pitcher_stat_categories, 'pitcher')}</div>
        </div>
      </Panel>
      <Panel title="陣容守位" description="每個守位的格數">
        <div className="flex flex-wrap gap-2 px-4 py-4 sm:px-6">
          {positions.map(([pos, n]) => (
            <span key={pos} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm dark:border-white/10 dark:bg-white/5"><b className="text-slate-900 dark:text-white">{pos === 'Minor' ? 'NA' : pos}</b><span className="font-mono text-slate-500 dark:text-slate-400">×{n}</span></span>
          ))}
        </div>
      </Panel>
    </div>
  )
}
