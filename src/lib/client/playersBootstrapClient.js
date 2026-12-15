import { apiFetch } from '@/lib/client/apiFetch';
const playersBootstrapCache = new Map();
const playersBootstrapInFlight = new Map();

export async function getPlayersBootstrap(leagueId, { forceRefresh = false } = {}) {
  if (!leagueId) {
    throw new Error('缺少 leagueId');
  }

  if (!forceRefresh && playersBootstrapCache.has(leagueId)) {
    return playersBootstrapCache.get(leagueId);
  }

  if (!forceRefresh && playersBootstrapInFlight.has(leagueId)) {
    return playersBootstrapInFlight.get(leagueId);
  }

  const request = (async () => {
    try {
      const data = await apiFetch(`/api/league/${leagueId}/players-bootstrap`, { fallbackError: '讀取球員資料失敗' });
      playersBootstrapCache.set(leagueId, data);
      return data;
    } finally {
      playersBootstrapInFlight.delete(leagueId);
    }
  })();

  playersBootstrapInFlight.set(leagueId, request);
  return request;
}

export function clearPlayersBootstrapCache(leagueId) {
  if (!leagueId) return;
  playersBootstrapCache.delete(leagueId);
  playersBootstrapInFlight.delete(leagueId);
}
