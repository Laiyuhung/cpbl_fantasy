'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import PageLoader from '@/components/PageLoader';
import { FormHero, Notice, GHOST_BTN, PRIMARY_BTN } from '@/components/leagueForm/ui';

export default function AnnouncementsPage() {
  const router = useRouter();
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    loadAnnouncements();
    checkAdminStatus();
  }, []);

  const loadAnnouncements = async () => {
    try {
      const res = await fetch('/api/announcements');
      const data = await res.json();

      if (data.success) {
        setAnnouncements(data.announcements);
      } else {
        setError(data.error || '無法載入公告');
      }
    } catch (e) {
      console.error('Error loading announcements:', e);
      setError('載入公告時發生錯誤');
    } finally {
      setLoading(false);
    }
  };

  const checkAdminStatus = async () => {
    try {
      const userIdCookie = document.cookie
        .split('; ')
        .find(row => row.startsWith('user_id='));
      const userId = userIdCookie?.split('=')[1];

      if (userId) {
        const res = await fetch('/api/username', { method: 'POST' });
        const data = await res.json();
        setIsAdmin(Boolean(data?.is_admin ?? data?.isAdmin));
      }
    } catch (e) {
      console.error('Error checking admin status:', e);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:py-8">
      <FormHero eyebrow="公告" title="系統公告" subtitle="網站的最新消息與更新。">
        <button onClick={() => router.push('/home')} className={`${GHOST_BTN} !border-white/20 !bg-white/10 !text-white !py-2 hover:!bg-white/20`}>← 回首頁</button>
        {isAdmin && (
          <button onClick={() => router.push('/admin/announcements')} className={`${PRIMARY_BTN} !py-2`}>管理公告</button>
        )}
      </FormHero>

      <div className="mt-6">
        {error && <Notice tone="error" className="mb-4">{error}</Notice>}

        {loading ? (
          <PageLoader text="載入公告中…" />
        ) : announcements.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 py-16 text-center">
            <div className="mb-2 text-3xl">📣</div>
            <p className="text-lg font-bold text-slate-700 dark:text-slate-200">目前沒有公告</p>
          </div>
        ) : (
          <div className="space-y-4">
            {announcements.map((announcement) => (
              <article
                key={announcement.id}
                className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-5 sm:p-6 shadow-sm"
              >
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-cyan-500" />
                  <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">{announcement.title}</h2>
                  <time className="ml-auto text-xs font-medium text-slate-500 dark:text-slate-400">
                    {new Date(announcement.created_at).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                  </time>
                </div>
                <p className="whitespace-pre-wrap text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-300">
                  {announcement.content}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
