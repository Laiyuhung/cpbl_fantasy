'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getUsernameInfo } from '@/lib/usernameClient'

export default function NotificationSwitchPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const userId = document.cookie.split('; ').find((row) => row.startsWith('user_id='))?.split('=')[1];
        if (!userId) { router.push('/login'); return; }
        const adminData = await getUsernameInfo();
        if (!(adminData?.is_admin ?? adminData?.isAdmin)) { router.push('/home'); return; }
        setIsAdmin(true);
        const res = await fetch('/api/admin/notifications-switch', { cache: 'no-store' });
        const data = await res.json();
        if (data?.success) setEnabled(data.enabled !== false);
      } catch (e) {
        console.error('Error checking access:', e);
        setError('無法驗證管理員權限');
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const toggle = async () => {
    const next = !enabled;
    if (!next && !window.confirm('確定要關閉【所有人】的通知嗎？關閉期間不會產生任何新通知，也不會推播。')) return;
    setSaving(true); setMessage(''); setError('');
    try {
      const res = await fetch('/api/admin/notifications-switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }) });
      const data = await res.json();
      if (!res.ok || !data.success) setError(data.error || '更新通知開關失敗');
      else { setEnabled(next); setMessage(next ? '通知已開啟，之後發生的事會正常通知' : '通知已關閉：所有人都不會再收到新通知與推播'); }
    } catch (e) {
      console.error('Error updating notification switch:', e);
      setError('更新通知開關時發生錯誤');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-cyan-200 border-t-cyan-500 dark:border-cyan-500/30" />
      </div>
    );
  }
  if (!isAdmin) return null;

  return (
    <div className="p-4 sm:p-8">
      <div className="mx-auto max-w-2xl">
        <div className="mb-8">
          <button onClick={() => router.push('/admin')} className="flex items-center gap-2 text-cyan-600 transition-colors hover:text-cyan-700 dark:text-cyan-400 dark:hover:text-cyan-300">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            返回後台
          </button>
        </div>

        <div className="rounded-2xl border border-cyan-200 bg-white/90 p-6 shadow-2xl backdrop-blur dark:border-cyan-500/30 dark:bg-slate-900/70 sm:p-8">
          <h1 className="mb-2 text-3xl font-black text-slate-900 dark:text-white sm:text-4xl">通知總開關</h1>
          <p className="mb-8 text-slate-700 dark:text-slate-300">一鍵開關【所有人】的通知（站內通知與手機推播）。</p>

          <div className="mb-8 rounded-xl border border-slate-200 bg-slate-50/80 p-6 dark:border-slate-700 dark:bg-slate-900/50">
            <p className="mb-2 text-sm font-semibold text-slate-500 dark:text-slate-400">目前狀態</p>
            <div className="flex items-center gap-4">
              <div className={`h-4 w-4 rounded-full ${enabled ? 'bg-green-500' : 'bg-red-500 animate-pulse'}`} />
              <span data-testid="notification-switch-state" className="text-2xl font-bold text-slate-900 dark:text-white">{enabled ? '通知運作中' : '通知已關閉'}</span>
            </div>
          </div>

          {message && <div className="mb-6 rounded-lg border border-green-200 bg-green-50 p-4 font-semibold text-green-700 dark:border-green-500/30 dark:bg-green-500/20 dark:text-green-300">{message}</div>}
          {error && <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 font-semibold text-red-700 dark:border-red-500/30 dark:bg-red-500/20 dark:text-red-300">{error}</div>}

          <button
            onClick={toggle}
            disabled={saving}
            data-testid="notification-switch-button"
            className={`w-full rounded-xl border px-6 py-4 text-lg font-black shadow-lg transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-50 ${enabled
              ? 'border-red-200 bg-red-600 text-white shadow-red-500/30 hover:bg-red-500 dark:border-red-500/30'
              : 'border-green-200 bg-green-600 text-white shadow-green-500/30 hover:bg-green-500 dark:border-green-500/30'}`}
          >
            {saving ? '更新中…' : enabled ? '關閉所有人的通知' : '開啟通知'}
          </button>

          <div className="mt-8 rounded-xl border border-cyan-200 bg-cyan-50 p-6 dark:border-cyan-500/30 dark:bg-cyan-500/10">
            <h3 className="mb-3 font-bold text-cyan-700 dark:text-cyan-300">運作方式</h3>
            <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
              <li>✓ 關閉後，交易、Waiver、球員異動、聯盟管理都不會再產生新通知，也不會推播</li>
              <li>✓ 已經存在的通知不會被刪，使用者仍看得到、可以標為已讀</li>
              <li>✓ 關閉期間發生的事，重新開啟後不會補發通知</li>
              <li>✓ 重新開啟時，1 天內還沒推播出去的舊通知會被推播</li>
              <li>✓ 不影響交易、Waiver 等原本的功能，只是不通知</li>
              <li>✓ 只有網站管理員能操作；使用者自己的通知偏好（個人設定）不受影響</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
