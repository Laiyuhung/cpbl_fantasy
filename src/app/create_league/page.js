'use client';

import { useEffect, useState } from 'react';
import CreateLeagueForm from '@/components/leagueForm/CreateLeagueForm';
import PageLoader from '@/components/PageLoader';
import { errMsg } from '@/lib/client/clientError'
import { getRenewInfo } from '@/lib/client/api/membership';
import Link from 'next/link';
import { getUsernameInfo } from '@/lib/client/usernameClient';
import { createClosedMessage, createCutoffHint } from '@/lib/shared/createCutoff';

// 開始計分日、季後賽開始日的可選日期都取自 /api/league-settings/start-dates（schedule_week）：
//   · 開始計分日：目標賽季對戰週的前 4 週（目前是 2027.3.27 起）。
//   · 季後賽開始日：對戰週的倒數第 7 週～倒數第 1 週；季後賽之後一定要留 1 週準備週，放不下就不給過（送出時檢查）。
//   · 測試賽季（supabase/sim/sim_season_generate.sql）存在而且還沒結束時，改用測試日期；一鍵清除後自動回到真正的賽季。
export default function CreateLeaguePage() {
  const [state, setState] = useState({ loading: true, info: null, error: '', renew: null, renewError: null, isSiteAdmin: false });

  // 續開聯盟：網址帶 ?renew=<舊聯盟編號>，帶入舊聯盟的設定與成員
  useEffect(() => {
    let cancelled = false;
    const renewId = new URLSearchParams(window.location.search).get('renew');
    const startDates = fetch('/api/league-settings/start-dates').then((r) => r.json());
    const renewInfo = renewId
      // 伺服器回錯誤（不能續開）時要顯示原因：轉成 { ok: false, body }；連不上才往外丟
      ? getRenewInfo(renewId, { full: true }).then((body) => ({ ok: true, body }), (e) => { if (e?.status) return { ok: false, body: e.data || {} }; throw e; })
      : Promise.resolve(null);
    // 網站管理員不受建立／續開截止限制（伺服器端也放行）；讀不到就當一般使用者
    const adminCheck = getUsernameInfo().then((i) => Boolean(i?.is_admin ?? i?.isAdmin), () => false);
    Promise.all([startDates, renewInfo, adminCheck])
      .then(([j, rn, isSiteAdmin]) => {
        if (cancelled) return;
        if (!j?.success) return setState({ loading: false, info: null, error: j?.error || '讀取開始計分日失敗', renew: null, renewError: null, isSiteAdmin });
        if (rn && !rn.ok) return setState({ loading: false, info: j, error: '', renew: null, renewError: { message: rn.body?.error || '無法續開這個聯盟', reason: rn.body?.reason || null, renewed_to: rn.body?.renewed_to || null }, isSiteAdmin });
        setState({ loading: false, info: j, error: '', renew: rn ? { league_id: renewId, settings: rn.body.settings, categoryWeights: rn.body.categoryWeights, members: rn.body.members } : null, renewError: null, isSiteAdmin });
      })
      .catch((e) => !cancelled && setState({ loading: false, info: null, error: errMsg(e, '讀取開始計分日失敗'), renew: null, renewError: null }));
    return () => { cancelled = true; };
  }, []);

  if (state.loading) return <PageLoader text="載入賽季資料中…" />;
  const wantsRenew = typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('renew'));
  // 最晚開始計分日的前 5 天起停止建立與續開（#507）：直接開啟這頁要說清楚，不顯示空表單；網站管理員不受限
  if (state.info?.closed && state.info.options.length > 0 && !state.isSiteAdmin) {
    const what = wantsRenew ? '續開' : '建立';
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center" data-testid="create-closed">
        <h1 className="text-xl font-black text-slate-900 dark:text-white">已停止{what}聯盟</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{createClosedMessage({ cutoffDate: state.info.cutoffDate, lastOptionDate: state.info.lastOptionDate, reason: state.info.closedReason }, what)}</p>
        <Link href="/home" className="mt-5 inline-flex rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400">回首頁</Link>
      </div>
    );
  }
  if (state.error || !state.info || state.info.options.length === 0) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center" data-testid="no-start-dates">
        <h1 className="text-xl font-black text-slate-900 dark:text-white">目前無法建立聯盟</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{state.error || '還沒有可選的開始計分日（賽季的週次表尚未建立），請稍後再試或聯絡管理員。'}</p>
      </div>
    );
  }
  if (state.renewError) {
    const e = state.renewError;
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center" data-testid="renew-blocked">
        <h1 className="text-xl font-black text-slate-900 dark:text-white">無法續開這個聯盟</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{e.message}</p>
        {e.renewed_to?.league_id && (
          <Link href={`/league/${e.renewed_to.league_id}`} className="mt-5 inline-flex rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400">前往續開的聯盟「{e.renewed_to.name}」</Link>
        )}
      </div>
    );
  }
  const { info } = state;
  const cutoffHint = createCutoffHint({ closed: Boolean(info.closed), cutoffDate: info.cutoffDate, daysLeft: info.daysLeft });
  return (
    <>
      {info.closed && state.isSiteAdmin && (
        <div data-testid="create-closed-admin" className="mx-auto mt-4 max-w-4xl rounded-xl border border-amber-400/50 bg-amber-50 px-4 py-2 text-center text-sm font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          本賽季已停止{wantsRenew ? '續開' : '建立'}聯盟（一般玩家看不到入口）；你是網站管理員，不受限制。
        </div>
      )}
      {cutoffHint && (
        <div data-testid="create-cutoff-hint" className="mx-auto mt-4 max-w-4xl rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-center text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
          {cutoffHint}
        </div>
      )}
      {info.isTest && (
        <div data-testid="test-season-banner" className="mx-auto mt-4 max-w-4xl rounded-xl border border-amber-400/50 bg-amber-50 px-4 py-2 text-center text-sm font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          目前是「測試賽季」的日期（測試資料清除後會自動換回正式賽季）
        </div>
      )}
      <CreateLeagueForm
        defaultStartScoring={info.default || info.options[0]}
        startScoringOptions={info.options}
        playoffsStartOptions={info.playoffsStartOptions}
        defaultPlayoffsStart={info.playoffsStartDefault}
        weekStarts={info.weekStarts}
        renew={state.renew}
      />
    </>
  );
}
