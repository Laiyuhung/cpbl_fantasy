'use client';
import PageLoader from '@/components/PageLoader';
import useConfirm from '@/lib/client/useConfirm';
import { getMyManagerId } from '@/lib/client/currentUser';
import { getJoinStatus, joinLeague } from '@/lib/client/api/membership';
import { responseOf } from '@/lib/client/apiFetch';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useRouter } from '@/lib/client/navigation';
import { FormHero, Chip, Notice, SuccessOverlay, StateScreen, PRIMARY_BTN, GHOST_BTN } from '@/components/leagueForm/ui';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import { optionLabel } from '@/components/leagueForm/labels';
import LeagueRulesSections from '@/components/league/LeagueRulesSections';
import useCreateCutoff from '@/hooks/useCreateCutoff';
import { joinClosedMessage } from '@/lib/shared/createCutoff';

// 唯讀顯示一個設定值：空值顯示「—」，並把英文選項轉成中文
const show = (key, value) => (value === null || value === undefined || value === '' ? '—' : optionLabel(key, value));

export default function JoinLeaguePage() {
  const { askConfirm, dialog } = useConfirm();
  const params = useParams();
  const router = useRouter();
  const leagueId = params.leagueId;
  const getInviteCode = () => new URLSearchParams(window.location.search).get('code') || '';

  const [loading, setLoading] = useState(true);
  const [leagueSettings, setLeagueSettings] = useState(null);
  const [categoryWeights, setCategoryWeights] = useState({ batter: {}, pitcher: {} });
  const [error, setError] = useState('');
  const [joinBlockedReason, setJoinBlockedReason] = useState('');
  // 過了最晚可選開始計分日：伺服器端擋所有加入方式（網站管理員例外），這裡先顯示說明、不讓人白按（#507）
  const { hideJoin, joinBlocked, cutoff: seasonCutoff } = useCreateCutoff();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinStatus, setJoinStatus] = useState(null); // null, 'success', 'error'
  const [joinMessage, setJoinMessage] = useState('');
  const [currentMembers, setCurrentMembers] = useState(0);
  const [maxTeams, setMaxTeams] = useState(0);
  const [leagueStatus, setLeagueStatus] = useState('');
  const [invited, setInvited] = useState(false);
  const [inviteId, setInviteId] = useState('');
  const [declining, setDeclining] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);
  const [approvalChanged, setApprovalChanged] = useState(false);

  useEffect(() => {
    if (!leagueId) return;

    const fetchLeagueInfo = async () => {
      try {
        // Check if user is logged in
        const managerId = getMyManagerId() || undefined;
        setIsLoggedIn(!!managerId);

        let reservedOthers = 0;
        // 是否被管理員直接邀請（續開聯盟的邀請）
        if (managerId) {
          try {
            const jd = await getJoinStatus(leagueId, { managerId, code: getInviteCode() });
            if (jd?.invited) { setInvited(true); if (jd.invite_id) setInviteId(jd.invite_id); }
            reservedOthers = Number(jd?.reserved_others) || 0; setNeedsApproval(Boolean(jd?.needs_approval))
          } catch { /* 忽略：沒有邀請提示而已 */ }
        }

        // Fetch league settings
        const response = await fetch(`/api/league/${leagueId}${getInviteCode() ? `?code=${encodeURIComponent(getInviteCode())}` : ''}`);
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
          } else if (memberCount + reservedOthers >= maxTeamsVal) {
            setJoinBlockedReason('這個聯盟剩下的名額已被邀請中的玩家預留，請等對方回覆，或請管理員先取消邀請。');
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
        const response = await fetch(`/api/league-settings/weights?league_id=${leagueId}${getInviteCode() ? `&code=${encodeURIComponent(getInviteCode())}` : ''}`);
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

  const handleDecline = async () => {
    if (!(await askConfirm({ title: '婉拒邀請', message: '確定要婉拒這個邀請嗎？', confirmText: '婉拒', tone: 'danger' }))) return;
    setDeclining(true);
    try {
      const managerId = getMyManagerId() || undefined;
      const data = await responseOf(joinLeague(leagueId, { manager_id: managerId, action: 'decline' }));
      if (data.success) router.push('/home');
      else { setJoinStatus('error'); setJoinMessage(data.error || '婉拒失敗'); }
    } catch {
      setJoinStatus('error'); setJoinMessage('婉拒失敗，請稍後再試');
    } finally {
      setDeclining(false);
    }
  };

  const handleJoin = async () => {
    const inviteCode = getInviteCode();
    if (!isLoggedIn) {
      router.push(`/login?redirect=${encodeURIComponent(`/league/${leagueId}/join${inviteCode ? `?code=${inviteCode}` : ''}`)}`);
      return;
    }

    setJoining(true);
    try {
      setApprovalChanged(false);
      const managerId = getMyManagerId() || undefined;

      // 伺服器有回應（成功或拒絕）都拿到內容；連不上才進 catch
      const result = await responseOf(joinLeague(leagueId, { manager_id: managerId, code: inviteCode, expect_approval: needsApproval }));

      if (result.success && result.pending) {
        setJoinStatus('pending');
        setJoinMessage(result.message || '申請已送出，等管理員審核');
      } else if (result.success) {
        setJoinStatus('success');
        setJoinMessage('成功加入聯盟！');

        // Dispatch event to refresh navbar leagues
        window.dispatchEvent(new Event('leagues-changed'));

        setTimeout(() => router.push(`/league/${leagueId}`), 2000);
      } else {
        if (result.code === 'APPROVAL_CHANGED') {
          // 審核設定在他開著頁面時變了：按鈕改成對的字、顯示提醒（不算失敗），讓他確認後再按一次
          setNeedsApproval(Boolean(result.needs_approval));
          setApprovalChanged(true);
          setJoinStatus(null);
          setJoinMessage(result.error);
          setTimeout(() => document.querySelector('[data-testid=approval-changed]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
        } else {
          setJoinStatus('error');
          setJoinMessage(result.error || '加入聯盟失敗');
        }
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

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
      {dialog}
      <div className={`transition-all duration-300 ${joinBlockedReason || joinBlocked ? 'pointer-events-none blur-sm' : ''}`}>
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
          <LeagueRulesSections s={s} currentMembers={currentMembers} maxTeams={maxTeams} categoryWeights={categoryWeights} />

          {invited && (
            <Notice tone="info">
              <span className="font-bold">管理員邀請你加入這個聯盟。</span>不需要邀請碼，確認規則後按「加入聯盟」即可；不想加入也可以婉拒。{inviteId && <> <a href={`/invite/${inviteId}`} className="font-bold underline">前往你的專屬邀請頁</a></>}
            </Notice>
          )}

          {approvalChanged && joinStatus !== 'error' && <div data-testid="approval-changed"><Notice tone="warn"><span className="font-bold">審核設定有變動：</span>{joinMessage}</Notice></div>}

          {joinStatus === 'error' && <Notice tone="error"><span className="font-bold">加入失敗：</span>{joinMessage}</Notice>}

          {!isLoggedIn && (
            <Notice tone="warn">
              <span className="font-bold">請先登入。</span>登入後才能加入這個聯盟，邀請連結在你登入之後仍然有效。
            </Notice>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
            {invited && <button onClick={handleDecline} disabled={declining} className={GHOST_BTN}>{declining ? '處理中…' : '婉拒邀請'}</button>}
            <button onClick={() => router.push('/home')} className={GHOST_BTN}>取消</button>
            <button onClick={handleJoin} disabled={joining} className={PRIMARY_BTN}>
              {joining ? (
                <>
                  <svg className="h-4 w-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
                  </svg>
                  {needsApproval ? '送出中…' : '加入中…'}
                </>
              ) : isLoggedIn ? (needsApproval ? '申請加入' : '加入聯盟') : '登入後加入'}
            </button>
          </div>
        </div>
      </div>

      {(joinBlockedReason || joinBlocked) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm"></div>
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-6 sm:p-8 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/15">
              <svg className="h-8 w-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
            </div>
            <h2 className="mb-2 text-xl font-black text-slate-900 dark:text-white">目前無法加入</h2>
            <p className="mb-6 text-sm text-slate-600 dark:text-slate-300" data-testid="join-blocked-reason">{joinBlockedReason || joinClosedMessage({ lastOptionDate: seasonCutoff?.lastOptionDate })}</p>
            <div className="flex gap-3">
              {!hideJoin && <button onClick={() => router.push('/public_league')} className={`${GHOST_BTN} flex-1`}>瀏覽公開聯盟</button>}
              <button onClick={() => router.push('/home')} className={`${PRIMARY_BTN} flex-1`}>回首頁</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
