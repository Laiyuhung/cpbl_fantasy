import { apiFetch } from '@/lib/client/apiFetch';
let homeBootstrapCache = null;
let homeBootstrapPromise = null;

export async function getHomeBootstrap({ forceRefresh = false } = {}) {
  if (!forceRefresh && homeBootstrapCache) {
    return homeBootstrapCache;
  }

  if (!forceRefresh && homeBootstrapPromise) {
    return homeBootstrapPromise;
  }

  homeBootstrapPromise = apiFetch('/api/home/bootstrap', { fallbackError: '讀取首頁資料失敗' })
    .then((data) => {
      homeBootstrapCache = data;
      return data;
    })
    .finally(() => {
      homeBootstrapPromise = null;
    });

  return homeBootstrapPromise;
}

export function clearHomeBootstrapCache() {
  homeBootstrapCache = null;
  homeBootstrapPromise = null;
}
