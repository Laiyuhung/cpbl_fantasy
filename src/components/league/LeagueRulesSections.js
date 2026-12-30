'use client';
// 聯盟規則的唯讀顯示（加入頁與專屬邀請頁共用）：基本設定、選秀、交易與 Waiver、陣容、季後賽、計分項目。
import { FormSection, FieldRow } from '@/components/leagueForm/ui';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import { optionLabel, fieldLabel } from '@/components/leagueForm/labels';
import StatName from '@/components/StatName';
import { draftOrderLabel } from '@/lib/shared/draftSequence';
import { manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline';

// 唯讀顯示一個設定值：空值顯示「—」，並把英文選項轉成中文
const show = (key, value) => (value === null || value === undefined || value === '' ? '—' : optionLabel(key, value));
const Value = ({ children }) => <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">{children}</p>;

export default function LeagueRulesSections({ s, currentMembers, maxTeams, categoryWeights = { batter: {}, pitcher: {} } }) {
  const isFull = currentMembers >= maxTeams && maxTeams > 0;
  const fantasyPoints = s.scoring_type === 'Head-to-Head Fantasy Points';
  const rosterPositions = s.roster_positions ? Object.entries(s.roster_positions) : [];

  const StatList = ({ title, list, weights }) => (
    <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3">
      <div className="mb-2 text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400">{title}（{list.length}）</div>
      <div className="flex flex-wrap gap-1.5">
        {list.map((stat, idx) => (
          <span key={idx} className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200">
            <StatName option={stat} pitcher={title === '投手'} />
            {fantasyPoints && weights[stat] && <span className="font-bold text-amber-600 dark:text-amber-300">×{weights[stat]}</span>}
          </span>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <FormSection id="basic" index={1} title="基本設定">
        <FieldRow label="隊伍數"><Value>{currentMembers} / {maxTeams || s.max_teams || '—'}{isFull && <span className="ml-2 text-xs font-normal text-red-500">（已滿）</span>}</Value></FieldRow>
        <FieldRow label={<span className="inline-flex items-center gap-1.5">{fieldLabel('Scoring Type')}<ScoringTypeInfo type={s.scoring_type} /></span>}><Value>{show('Scoring Type', s.scoring_type)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Start Scoring On')}><Value>{show('Start Scoring On', s.start_scoring_on)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Make League Publicly Viewable')}><Value>{show('Make League Publicly Viewable', s.make_league_publicly_viewable)}</Value></FieldRow>
      </FormSection>

      <FormSection id="draft" index={2} title="選秀設定">
        <FieldRow label={fieldLabel('Draft Type')}><Value>{show('Draft Type', s.draft_type)}</Value></FieldRow>
        {(s.draft_type === 'Live Draft' || s.draft_type === 'Manual Entry') && <FieldRow label={fieldLabel('Draft Order Type')}><Value>{draftOrderLabel(s.draft_order_type)}</Value></FieldRow>}
        {s.draft_type === 'Manual Entry' ? (
          // 手動登錄（#503／#511）：沒有選秀時間與每次選秀時限，改顯示登錄期限（台灣日期，當天 23:59 截止）
          <FieldRow label={fieldLabel('Manual Draft Deadline')}><Value>{s.manual_draft_deadline ? `${manualDeadlineFromIso(s.manual_draft_deadline)} 23:59` : '—'}</Value></FieldRow>
        ) : (
          <>
            <FieldRow label={fieldLabel('Live Draft Time')}><Value>{s.live_draft_time ? new Date(s.live_draft_time).toLocaleString('zh-TW') : '—'}</Value></FieldRow>
            <FieldRow label={fieldLabel('Live Draft Pick Time')}><Value>{show('Live Draft Pick Time', s.live_draft_pick_time)}</Value></FieldRow>
          </>
        )}
        <FieldRow label={fieldLabel('Post Draft Waiver Time')}><Value>{show('Post Draft Waiver Time', s.post_draft_players_unfreeze_time)}</Value></FieldRow>
      </FormSection>

      <FormSection id="trade" index={3} title="交易與 Waiver">
        <FieldRow label={fieldLabel('Trade Review')}><Value>{show('Trade Review', s.trade_review)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Trade Reject Time')}><Value>{show('Trade Reject Time', s.trade_reject_time)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Trade Reject percentage needed')}><Value>{show('Trade Reject percentage needed', s.trade_reject_percentage)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Trade Deadline')}><Value>{show('Trade Deadline', s.trade_end_date)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Max Acquisitions per Week')}><Value>{show('Max Acquisitions per Week', s.max_acquisitions_per_week)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Waiver Players Time')}><Value>{show('Waiver Players Time', s.waiver_players_unfreeze_time)}</Value></FieldRow>
      </FormSection>

      <FormSection id="roster" index={4} title="陣容設定">
        <FieldRow label="允許直接加入 NA 格"><Value>{show('Yes', s.allow_injured_to_injury_slot)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Min Innings pitched per team per week')}><Value>{show('', s.min_innings_pitched_per_week)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Foreigner On Team Limit')}><Value>{s.foreigner_on_team_limit === null ? '不限' : show('', s.foreigner_on_team_limit)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Foreigner Active Limit')}><Value>{s.foreigner_active_limit === null ? '不限' : show('', s.foreigner_active_limit)}</Value></FieldRow>
        {rosterPositions.length > 0 && (
          <FieldRow label={fieldLabel('Roster Positions')}>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {rosterPositions.map(([pos, count]) => (
                <div key={pos} className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-2 py-1 text-center text-sm">
                  <span className="font-black text-cyan-600 dark:text-cyan-300">{pos}</span> <span className="text-slate-700 dark:text-slate-200">{count}</span>
                </div>
              ))}
            </div>
          </FieldRow>
        )}
      </FormSection>

      <FormSection id="playoffs" index={5} title="季後賽設定">
        <FieldRow label={fieldLabel('Playoffs')}><Value>{show('Playoffs', s.playoffs)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Playoffs start')}><Value>{show('Playoffs start', s.playoffs_start)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Playoff/ranking Tie-Breaker')}><Value>{show('Playoff/ranking Tie-Breaker', s.playoff_tie_breaker)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Playoff Reseeding')}><Value>{show('Playoff Reseeding', s.playoff_reseeding)}</Value></FieldRow>
        <FieldRow label={fieldLabel('Lock Eliminated Teams')}><Value>{show('Lock Eliminated Teams', s.lock_eliminated_teams)}</Value></FieldRow>
      </FormSection>

      {(s.batter_stat_categories?.length > 0 || s.pitcher_stat_categories?.length > 0) && (
        <FormSection id="stats" index={6} title="計分項目" desc={fantasyPoints ? '積分制：×數字是每個項目的權重' : undefined}>
          <div className="grid gap-3 px-4 py-4 sm:px-6 md:grid-cols-2">
            {s.batter_stat_categories?.length > 0 && <StatList title="打者" list={s.batter_stat_categories} weights={categoryWeights.batter} />}
            {s.pitcher_stat_categories?.length > 0 && <StatList title="投手" list={s.pitcher_stat_categories} weights={categoryWeights.pitcher} />}
          </div>
        </FormSection>
      )}

    </>
  );
}
