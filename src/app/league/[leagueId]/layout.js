'use client';
import PageLoader from '@/components/PageLoader';
import { StateScreen } from '@/components/leagueForm/ui';

import { useEffect, useState } from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { getLeagueOverview } from '@/lib/leagueOverviewClient';
import { getCurrentUsername } from '@/lib/usernameClient';
import { getRosterBootstrap } from '@/lib/rosterBootstrapClient';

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

    // /roster 頁的資料不依賴下面的權限檢查：先平行開始載入（結果存在 rosterBootstrapClient 的快取，頁面掛載時直接拿）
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
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const currentUserId = cookie?.split('=')[1];
        let adminBypass = false;

        // Admin can view all pages under /league/[leagueId] regardless of membership.
        try {
          const currentUser = await getCurrentUsername();
          if (currentUser?.is_admin) {
            adminBypass = true;
            setIsAdmin(true);
            setAccessDenied(false);
            setError('');
          }
        } catch (adminErr) {
          console.error('Admin check failed:', adminErr);
        }

        if (!currentUserId) {
          if (!adminBypass) {
            setAccessDenied(true);
            setError('Please log in to view this league');
          }
          setLoading(false);
          return;
        }

        // 選秀頁只需要成員清單來確認身分：用輕量的 /api/league/[id]（約 0.3–0.6 秒）取代很重的 overview-bootstrap（約 2–8 秒）
        const result = (pathname || '').endsWith('/draft')
          ? await (await fetch(`/api/league/${leagueId}`)).json()
          : await getLeagueOverview(leagueId);

        if (result.success && result.members) {
          const isMember = result.members.some(m => m.manager_id === currentUserId);

          if (!isMember && !adminBypass) {
            setAccessDenied(true);
            setError('Access Denied: You are not a member of this league');
            setLoading(false);
            return;
          }

          const currentMember = result.members.find(m => m.manager_id === currentUserId);
          setCurrentUserRole(currentMember?.role || 'member');
        }
      } catch (err) {
        console.error('Error fetching user role:', err);
        setError('Failed to verify access');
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
