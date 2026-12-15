import { apiFetch } from '@/lib/client/apiFetch';
const overviewCache = new Map();
const overviewInFlight = new Map();

// 非成員（例如公開聯盟的訪客、被邀請但還沒加入的人）打 bootstrap 會得到 403；
// 這時改讀只需要「可閱讀」權限的 /api/league/[id]（只多一個請求，不是重試）。其他失敗直接丟錯誤。
async function fetchReadOnlyOverview(leagueId) {
  const data = await apiFetch(`/api/league/${leagueId}`, { fallbackError: '讀取聯盟總覽失敗' });
  return { ...data, apiIntegrationBeta: false };
}

export async function getLeagueOverview(leagueId, { forceRefresh = false } = {}) {
  if (!leagueId) {
    throw new Error('缺少 leagueId');
  }

  if (!forceRefresh && overviewCache.has(leagueId)) {
    return overviewCache.get(leagueId);
  }

  if (!forceRefresh && overviewInFlight.has(leagueId)) {
    return overviewInFlight.get(leagueId);
  }

  const request = (async () => {
    try {
      try {
        const data = await apiFetch(`/api/league/${leagueId}/overview-bootstrap`, { fallbackError: '讀取聯盟總覽失敗' });
        const payload = { ...data, apiIntegrationBeta: Boolean(data.apiIntegrationBeta) };
        overviewCache.set(leagueId, payload);
        return payload;
      } catch (err) {
        if (err?.status !== 403) throw err;
      }

      const readOnly = await fetchReadOnlyOverview(leagueId);
      overviewCache.set(leagueId, readOnly);
      return readOnly;
    } finally {
      overviewInFlight.delete(leagueId);
    }
  })();

  overviewInFlight.set(leagueId, request);
  return request;
}

export function clearLeagueOverviewCache(leagueId) {
  if (!leagueId) return;
  overviewCache.delete(leagueId);
  overviewInFlight.delete(leagueId);
}
