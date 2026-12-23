'use client';
import PageLoader from '@/components/PageLoader';
import { getMyManagerId } from '@/lib/client/currentUser';
import { StateScreen } from '@/components/leagueForm/ui';

import { useEffect, useState } from 'react';
import { useParams, usePathname } from 'next/navigation';
import { useRouter } from '@/lib/client/navigation';
import { getCurrentUsername } from '@/lib/client/usernameClient';
import { checkLeagueAccess } from '@/lib/shared/leagueAccess';
import { getRosterBootstrap } from '@/lib/client/api/leagueRead';

export default function LeagueLayout({ children }) {
  const params = useParams();
  const pathname = usePathname();
  const router = useRouter();
  const leagueId = params.leagueId;

  const [currentUserRole, setCurrentUserRole] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!leagueId) return;

    // /roster 頁的資料不依賴下面的權限檢查：先平行開始載入（結果存在 client/api/leagueRead 的快取，頁面掛載時直接拿）
    if ((pathname || '').endsWith('/roster')) {
      getRosterBootstrap(leagueId).catch(() => {}); // prefetch
    }

    // 如果是 join 頁面，不需要檢查權限
    if (pathname.includes('/join')) {
      setLoading(false);
      return;
    }

    const fetchUserRole = async () => {
      try {
        const currentUserId = getMyManagerId() || undefined;
        const access = await checkLeagueAccess({
          currentUserId,
          allowPublicOverview: pathname === `/league/${leagueId}`,
          getUser: getCurrentUsername,
          fetchMembers: async (fresh) => {
            const res = await fetch(`/api/league/${leagueId}${fresh ? '?fresh=1' : ''}`);
            // 伺服器現在會對「不是成員、也不是公開聯盟」的人回 403：當成「成員名單裡沒有我」→ 擋下，不要放行
            if (res.status === 403) return { success: true, members: [] };
            return res.json();
          },
          onAdminCheckError: (e) => console.error('Admin check failed:', e),
        });

        if (access.isAdmin) { setIsAdmin(true); }
        if (access.status === 'login' || access.status === 'denied') {
          setAccessDenied(true);
          setError(access.error);
        } else if (access.status === 'error') {
          setError(access.error);
        } else {
          setAccessDenied(false);
          setError('');
          if (access.role) setCurrentUserRole(access.role);
        }
      } catch (err) {
        console.error('Error fetching user role:', err);
        setError('驗證權限失敗');
      } finally {
        setLoading(false);
      }
    };

    fetchUserRole();
  }, [leagueId, pathname]);

  const isActive = (path) => {
    if (path === `/league/${leagueId}`) {
      return pathname === path;
    }
    return pathname.startsWith(path);
  };

  // Loading state
  if (loading) {
    return (
      <PageLoader fullScreen text="載入中…" />
    );
  }

  // 沒有權限／找不到聯盟
  if (accessDenied) {
    return (
      <StateScreen
        tone="red"
        title="無法進入這個聯盟"
        text={error || '你不是這個聯盟的成員。'}
        actionLabel="回首頁"
      />
    );
  }

  return (
    <div className="min-h-screen">
      {/* Sub Navigation */}


      {/* Page Content */}
      {children}
    </div>
  );
}
