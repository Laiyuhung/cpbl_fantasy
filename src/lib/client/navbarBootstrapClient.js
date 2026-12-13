import { primeUsernameInfo } from '@/lib/client/usernameClient';

const navbarBootstrapCache = {
  data: null,
  inFlight: null,
};

export async function getNavbarBootstrap({ forceRefresh = false } = {}) {
  if (!forceRefresh && navbarBootstrapCache.data) {
    return navbarBootstrapCache.data;
  }

  if (!forceRefresh && navbarBootstrapCache.inFlight) {
    return navbarBootstrapCache.inFlight;
  }

  navbarBootstrapCache.inFlight = fetch('/api/navbar/bootstrap')
    .then((res) => res.json())
    .then((data) => {
      if (!data?.success) {
        throw new Error(data?.error || '讀取導覽列資料失敗');
      }
      navbarBootstrapCache.data = data;
      // 同一份使用者資料順便填進 /api/username 的快取，之後各頁不必再打一次
      if (data.user && data.user.must_change_password !== undefined) primeUsernameInfo(data.user);
      return data;
    })
    .finally(() => {
      navbarBootstrapCache.inFlight = null;
    });

  return navbarBootstrapCache.inFlight;
}

export function clearNavbarBootstrapCache() {
  navbarBootstrapCache.data = null;
  navbarBootstrapCache.inFlight = null;
}
