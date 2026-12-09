'use client';
import PageLoader from '@/components/PageLoader';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { FormHero, Chip, FormSection, FieldRow, Notice, SuccessOverlay, StateScreen, PRIMARY_BTN, GHOST_BTN } from '@/components/leagueForm/ui';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import { optionLabel, fieldLabel } from '@/components/leagueForm/labels';
import StatName from '@/components/StatName';

// 唯讀顯示一個設定值：空值顯示「—」，並把英文選項轉成中文
const show = (key, value) => (value === null || value === undefined || value === '' ? '—' : optionLabel(key, value));
const Value = ({ children }) => <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">{children}</p>;

export default function JoinLeaguePage() {
  const params = useParams();
  const router = useRouter();
  const leagueId = params.leagueId;
  const getInviteCode = () => new URLSearchParams(window.location.search).get('code') || '';

  const [loading, setLoading] = useState(true);
  const [leagueSettings, setLeagueSettings] = useState(null);
  const [categoryWeights, setCategoryWeights] = useState({ batter: {}, pitcher: {} });
  const [error, setError] = useState('');
  const [joinBlockedReason, setJoinBlockedReason] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinStatus, setJoinStatus] = useState(null); // null, 'success', 'error'
  const [joinMessage, setJoinMessage] = useState('');
  const [currentMembers, setCurrentMembers] = useState(0);
  const [maxTeams, setMaxTeams] = useState(0);
  const [leagueStatus, setLeagueStatus] = useState('');

  useEffect(() => {
    if (!leagueId) return;

    const fetchLeagueInfo = async () => {
      try {
        // Check if user is logged in
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const managerId = cookie?.split('=')[1];
        setIsLoggedIn(!!managerId);

        // Fetch league settings
        const response = await fetch(`/api/league/${leagueId}`);
        const result = await response.json();

        if (response.ok && result.success) {
          setLeagueSettings(result.league);
          setCurrentMembers(result.members?.length || 0);
          setMaxTeams(result.maxTeams || result.league?.max_teams || 0);
          setLeagueStatus(result.status || '');

          // Check for join-blocking conditions
          const memberCount = result.members?.length || 0;
          const maxTeamsVal = result.maxTeams || result.league?.max_teams || 0;

          if (result.league?.is_finalized) {
            setJoinBlockedReason('這個聯盟已經鎖定隊伍名單，管理員已不再開放加入。');
          } else if (result.status !== 'pre-draft') {
            setJoinBlockedReason('這個聯盟已經選秀完成或已開始，無法再加入新成員。');
          } else if (memberCount >= maxTeamsVal) {
            setJoinBlockedReason('這個聯盟的隊伍名額已滿。');
          }

          // 如果是 Fantasy Points，載入權重
          if (result.league?.scoring_type === 'Head-to-Head Fantasy Points') {
            fetchCategoryWeights();
          }
        } else {
          setError(result.error || '無法載入聯盟資訊');
        }
      } catch (err) {
        console.error('Error fetching league:', err);
        setError('發生未預期的錯誤，請稍後再試');
      } finally {
        setLoading(false);
      }
    };

    const fetchCategoryWeights = async () => {
      try {
        const response = await fetch(`/api/league-settings/weights?league_id=${leagueId}`);
        const result = await response.json();
        if (result.success && result.data) {
          const batterWeights = {};
          const pitcherWeights = {};
          result.data.forEach(w => {
            if (w.category_type === 'batter') {
              batterWeights[w.category_name] = w.weight;
            } else if (w.category_type === 'pitcher') {
              pitcherWeights[w.category_name] = w.weight;
            }
          });
          setCategoryWeights({ batter: batterWeights, pitcher: pitcherWeights });
        }
      } catch (err) {
        console.error('Failed to fetch category weights:', err);
      }
    };

    fetchLeagueInfo();
  }, [leagueId]);

  const handleJoin = async () => {
    const inviteCode = getInviteCode();
    if (!isLoggedIn) {
      router.push(`/login?redirect=${encodeURIComponent(`/league/${leagueId}/join${inviteCode ? `?code=${inviteCode}` : ''}`)}`);
      return;
    }

    setJoining(true);
    try {
      const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
      const managerId = cookie?.split('=')[1];

      const response = await fetch(`/api/league/${leagueId}/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ manager_id: managerId, code: inviteCode }),
      });

      const result = await response.json();

      if (response.ok && result.success && result.pending) {
        setJoinStatus('pending');
        setJoinMessage(result.message || '申請已送出，等管理員審核');
      } else if (response.ok && result.success) {
        setJoinStatus('success');
        setJoinMessage('成功加入聯盟！');

        // Dispatch event to refresh navbar leagues
        window.dispatchEvent(new Event('leagues-changed'));

        setTimeout(() => router.push(`/league/${leagueId}`), 2000);
      } else {
        setJoinStatus('error');
        setJoinMessage(result.error || '加入聯盟失敗');
      }
    } catch (err) {
      console.error('Error joining league:', err);
      setJoinStatus('error');
      setJoinMessage('發生未預期的錯誤，請稍後再試');
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return <PageLoader fullScreen text="載入聯盟資訊中…" />;
  }

  if (error) {
    return (
      <StateScreen
        tone="red"
        title="無法開啟這個聯盟"
        text={error}
        actionLabel="回首頁"
        onAction={() => router.push('/home')}
      />
    );
  }

  if (joinStatus === 'pending') {
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <h2 className="mb-2 text-xl font-bold text-slate-900 dark:text-white">申請已送出</h2>
        <p className="mb-6 text-sm text-slate-600 dark:text-slate-300">{joinMessage}</p>
        <button onClick={() => router.push('/home')} className={PRIMARY_BTN}>回首頁</button>
      </div>
    );
  }

  if (joinStatus === 'success') {
    return <SuccessOverlay title="成功加入聯盟！" text="正在前往聯盟頁面…" />;
  }

  const s = leagueSettings;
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
    <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
      <div className={`transition-all duration-300 ${joinBlockedReason ? 'pointer-events-none blur-sm' : ''}`}>
        <button
          onClick={() => router.back()}
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          返回
        </button>

        <FormHero eyebrow="邀請加入" title={s.league_name} subtitle="先看看這個聯盟的規則，確認沒問題再加入。">
          <Chip tone="cyan">隊伍 {currentMembers} / {maxTeams || s.max_teams || '—'}{isFull ? '（已滿）' : ''}</Chip>
          <Chip>{show('Scoring Type', s.scoring_type)} <ScoringTypeInfo type={s.scoring_type} className="ml-1" /></Chip>
          {s.live_draft_time && <Chip tone="amber">選秀 {new Date(s.live_draft_time).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</Chip>}
        </FormHero>

        <div className="mt-6 space-y-5">
          <FormSection id="basic" index={1} title="基本設定">
            <FieldRow label="隊伍數"><Value>{currentMembers} / {maxTeams || s.max_teams || '—'}{isFull && <span className="ml-2 text-xs font-normal text-red-500">（已滿）</span>}</Value></FieldRow>
            <FieldRow label={<span className="inline-flex items-center gap-1.5">{fieldLabel('Scoring Type')}<ScoringTypeInfo type={s.scoring_type} /></span>}><Value>{show('Scoring Type', s.scoring_type)}</Value></FieldRow>
            <FieldRow label={fieldLabel('Start Scoring On')}><Value>{show('Start Scoring On', s.start_scoring_on)}</Value></FieldRow>
            <FieldRow label={fieldLabel('Make League Publicly Viewable')}><Value>{show('Make League Publicly Viewable', s.make_league_publicly_viewable)}</Value></FieldRow>
          </FormSection>

          <FormSection id="draft" index={2} title="選秀設定">
            <FieldRow label={fieldLabel('Draft Type')}><Value>{show('Draft Type', s.draft_type)}</Value></FieldRow>
            <FieldRow label={fieldLabel('Live Draft Time')}><Value>{s.live_draft_time ? new Date(s.live_draft_time).toLocaleString('zh-TW') : '—'}</Value></FieldRow>
            <FieldRow label={fieldLabel('Live Draft Pick Time')}><Value>{show('Live Draft Pick Time', s.live_draft_pick_time)}</Value></FieldRow>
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

          {joinStatus === 'error' && <Notice tone="error"><span className="font-bold">加入失敗：</span>{joinMessage}</Notice>}

          {!isLoggedIn && (
            <Notice tone="warn">
              <span className="font-bold">請先登入。</span>登入後才能加入這個聯盟，邀請連結在你登入之後仍然有效。
            </Notice>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
            <button onClick={() => router.push('/home')} className={GHOST_BTN}>取消</button>
            <button onClick={handleJoin} disabled={joining} className={PRIMARY_BTN}>
              {joining ? (
                <>
                  <svg className="h-4 w-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
                  </svg>
                  加入中…
                </>
              ) : isLoggedIn ? '加入聯盟' : '登入後加入'}
            </button>
          </div>
        </div>
      </div>

      {joinBlockedReason && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm"></div>
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-6 sm:p-8 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/15">
              <svg className="h-8 w-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
            </div>
            <h2 className="mb-2 text-xl font-black text-slate-900 dark:text-white">目前無法加入</h2>
            <p className="mb-6 text-sm text-slate-600 dark:text-slate-300">{joinBlockedReason}</p>
            <div className="flex gap-3">
              <button onClick={() => router.push('/public_league')} className={`${GHOST_BTN} flex-1`}>瀏覽公開聯盟</button>
              <button onClick={() => router.push('/home')} className={`${PRIMARY_BTN} flex-1`}>回首頁</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
