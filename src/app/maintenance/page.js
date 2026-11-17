'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import PageLoader from '@/components/PageLoader';
import { PRIMARY_BTN, GHOST_BTN } from '@/components/leagueForm/ui';

export default function MaintenancePage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [announcements, setAnnouncements] = useState([]);

  useEffect(() => {
    let isMounted = true;

    const fetchAllData = async () => {
      try {
        if (!isMounted) return;

        // 1. 檢查管理員身分
        const userIdCookie = document.cookie
          .split('; ')
          .find(row => row.startsWith('user_id='));
        const userId = userIdCookie?.split('=')[1];

        if (userId) {
          try {
            const userRes = await fetch('/api/username', { method: 'POST' });
            const userData = await userRes.json();
            if (isMounted && (userData?.is_admin ?? userData?.isAdmin)) setIsAdmin(true);
          } catch (e) { console.error('Admin check error:', e); }
        }

        // 2. 抓取最新公告
        try {
          const annRes = await fetch('/api/announcements');
          const annData = await annRes.json();
          if (isMounted && annData.success) {
            setAnnouncements(Array.isArray(annData.announcements) ? annData.announcements : []);
          }
        } catch (e) { console.error('Announcements error:', e); }

        // 全部抓完，關閉 Loading 狀態
        if (isMounted) setCheckingStatus(false);

      } catch (e) {
        console.error('Fetch error:', e);
        if (isMounted) setCheckingStatus(false);
      }
    };

    fetchAllData();

    return () => {
      isMounted = false;
    };
  }, [router]); // 只有在 router 改變時才會重新執行，且內部無定時器

  if (checkingStatus) {
    return <PageLoader fullScreen text="檢查系統狀態中…" />;
  }

  return (
    <div className="flex min-h-[80vh] items-center justify-center p-4">
      <div className="w-full max-w-xl">
        <div className="rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-8 sm:p-10 text-center shadow-xl">
          <div className="mb-6 flex justify-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full border border-amber-400/40 bg-amber-500/15">
              <svg className="h-10 w-10 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </div>
          </div>

          <h1 className="mb-3 text-3xl sm:text-4xl font-black text-slate-900 dark:text-white">系統維護中</h1>
          <p className="mb-2 text-base text-slate-600 dark:text-slate-300">我們正在進行系統維護，請稍後再回來。</p>
          <p className="mb-6 text-xs text-slate-500 dark:text-slate-400">維護完成後，重新整理頁面就能回到網站。</p>

          {announcements.length > 0 && (
            <div className="mt-6 border-t border-slate-200 dark:border-white/10 pt-5 text-left">
              <h2 className="mb-3 text-sm font-black tracking-wider text-slate-500 dark:text-slate-400">最新公告</h2>
              <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
                {announcements.slice(0, 3).map((ann) => (
                  <div key={ann.id} className="rounded-xl border border-amber-300/50 dark:border-amber-400/20 bg-amber-50 dark:bg-amber-500/10 p-4">
                    <p className="mb-1 text-sm font-bold text-slate-900 dark:text-amber-100">{ann.title}</p>
                    <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{ann.content}</p>
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{new Date(ann.created_at).toLocaleString('zh-TW', { hour12: false })}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-6 flex flex-col items-center gap-3 border-t border-slate-200 dark:border-white/10 pt-6 sm:flex-row sm:justify-center">
            <button onClick={() => window.location.reload()} className={GHOST_BTN}>重新整理</button>
            <button onClick={() => router.push('/home')} className={PRIMARY_BTN}>回首頁</button>
            {isAdmin ? (
              <button onClick={() => router.push('/admin')} className={GHOST_BTN}>前往後台</button>
            ) : (
              <button onClick={() => router.push('/login')} className={GHOST_BTN}>管理員登入</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
