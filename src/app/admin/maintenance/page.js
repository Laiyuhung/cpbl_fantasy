'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function MaintenanceSettingsPage() {
  const router = useRouter();
  const maintenanceApiDisabled = false;
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isUnderMaintenance, setIsUnderMaintenance] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Check admin access and load settings
  useEffect(() => {
    const checkAccess = async () => {
      try {
        const userIdCookie = document.cookie
          .split('; ')
          .find(row => row.startsWith('user_id='));
        const userId = userIdCookie?.split('=')[1];

        if (!userId) {
          router.push('/login');
          return;
        }

        // Check if user is admin
        const adminRes = await fetch('/api/username', { method: 'POST' });
        const adminData = await adminRes.json();

        if (!(adminData?.is_admin ?? adminData?.isAdmin)) {
          router.push('/home');
          return;
        }

        setIsAdmin(true);

        // 讀取目前的維護狀態
        const statusRes = await fetch('/api/admin/maintenance');
        const statusData = await statusRes.json();
        if (statusData?.success) setIsUnderMaintenance(Boolean(statusData.underMaintenance));
      } catch (e) {
        console.error('Error checking access:', e);
        setError('無法驗證管理員權限');
      } finally {
        setLoading(false);
      }
    };

    checkAccess();
  }, [router]);

  const handleToggleMaintenance = async () => {
    setSaving(true);
    setMessage('');
    setError('');

    try {
      const next = !isUnderMaintenance;
      const res = await fetch('/api/admin/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || '更新維護狀態失敗');
      } else {
        setIsUnderMaintenance(next);
        setMessage(next ? '維護模式已開啟：非管理員會被導向維護頁面（最多 5 秒後生效）' : '維護模式已關閉，網站恢復正常');
      }
    } catch (e) {
      console.error('Error updating maintenance status:', e);
      setError('更新維護狀態時發生錯誤');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="inline-block animate-spin">
            <div className="w-12 h-12 border-4 border-cyan-200 dark:border-cyan-500/30 border-t-cyan-500 rounded-full"></div>
          </div>
          <p className="mt-4 text-slate-500 dark:text-slate-400">載入中…</p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return null;
  }

  return (
    <div className="p-8">
      <div className="max-w-2xl mx-auto">
        <div className="mb-8">
          <button
            onClick={() => router.push('/admin')}
            className="text-cyan-600 dark:text-cyan-400 hover:text-cyan-700 dark:hover:text-cyan-300 flex items-center gap-2 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            返回後台
          </button>
        </div>

        <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur-lg border border-cyan-200 dark:border-cyan-500/30 rounded-2xl p-8 shadow-2xl backdrop-blur">
          <h1 className="text-4xl font-black text-slate-900 dark:text-white mb-2">系統維護</h1>
          <p className="text-slate-700 dark:text-slate-300 mb-8">
            控制全站維護模式。開啟後，所有非管理員使用者都會被導向維護頁面。
          </p>

          {/* Current Status */}
          <div className="mb-8 p-6 bg-slate-50/80 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-700">
            <p className="text-slate-500 dark:text-slate-400 text-sm font-semibold mb-2">目前狀態</p>
            <div className="flex items-center gap-4">
              <div
                className={`w-4 h-4 rounded-full ${
                  isUnderMaintenance ? 'bg-red-500 animate-pulse' : 'bg-green-500'
                }`}
              ></div>
              <span className="text-2xl font-bold text-slate-900 dark:text-white">
                {isUnderMaintenance ? '維護中' : '系統運作中'}
              </span>
            </div>
          </div>

          {/* Messages */}
          {message && (
            <div className="mb-6 p-4 bg-green-50 dark:bg-green-500/20 border border-green-200 dark:border-green-500/30 rounded-lg">
              <p className="text-green-700 dark:text-green-300 font-semibold">{message}</p>
            </div>
          )}

          {error && (
            <div className="mb-6 p-4 bg-red-50 dark:bg-red-500/20 border border-red-200 dark:border-red-500/30 rounded-lg">
              <p className="text-red-700 dark:text-red-300 font-semibold">{error}</p>
            </div>
          )}

          {/* Toggle Button */}
          <button
            onClick={handleToggleMaintenance}
            disabled={saving || maintenanceApiDisabled}
            className={`w-full py-4 px-6 rounded-xl font-black text-lg transition-all duration-300 border shadow-lg ${
              isUnderMaintenance
                ? 'bg-green-600 hover:bg-green-500 text-white border-green-200 dark:border-green-500/30 shadow-green-500/30'
                : 'bg-red-600 hover:bg-red-500 text-white border-red-200 dark:border-red-500/30 shadow-red-500/30'
            } disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            {saving ? (
              <span className="flex items-center justify-center gap-2">
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                更新中…
              </span>
            ) : maintenanceApiDisabled ? (
              '維護 API 已停用'
            ) : isUnderMaintenance ? (
              '關閉維護模式'
            ) : (
              '開啟維護模式'
            )}
          </button>

          {/* Info Box */}
          <div className="mt-8 p-6 bg-cyan-50 dark:bg-cyan-500/10 border border-cyan-200 dark:border-cyan-500/30 rounded-xl">
            <h3 className="text-cyan-700 dark:text-cyan-300 font-bold mb-3 flex items-center gap-2">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              運作方式
            </h3>
            <ul className="text-sm text-slate-700 dark:text-slate-300 space-y-2">
              <li>✓ 開啟後，所有非管理員使用者會被導向維護頁面</li>
              <li>✓ 非管理員的 API 請求會回 503，資料不會被讀寫</li>
              <li>✓ 管理員（需先登入）仍可進入所有區域；登入頁保持開放</li>
              <li>✓ 狀態最多 5 秒內生效（伺服器短暫快取）</li>
              <li>✓ 關閉後，使用者重新整理就能回到網站</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
