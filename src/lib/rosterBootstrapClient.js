import { getLeagueOverview } from '@/lib/leagueOverviewClient';

// 快取只留一小段時間：同一次進頁面時，layout 預先載入與頁面本身共用同一份；
// 但從別頁（異動球員後）回來時不會看到舊陣容。
const CACHE_TTL_MS = 20 * 1000;
const rosterBootstrapCache = new Map(); // key -> { at, data }
const rosterBootstrapInFlight = new Map();

async function fetchLeagueSettings(leagueId) {
  const res = await fetch(`/api/league-settings?league_id=${leagueId}`);
  const data = await res.json();

  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'Failed to fetch league settings');
  }

  return data;
}

// 網址帶 ?date=YYYY-MM-DD 時，用該日期當預設日期（後端會檢查是否在賽程內）
function getRequestedDate() {
  if (typeof window === 'undefined') return '';
  const value = new URLSearchParams(window.location.search).get('date') || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

export async function getRosterBootstrap(leagueId, { forceRefresh = false } = {}) {
  if (!leagueId) {
    throw new Error('leagueId is required');
  }

  const date = getRequestedDate();
  const key = `${leagueId}|${date}`;

  const cached = rosterBootstrapCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.data;
  }

  if (!forceRefresh && rosterBootstrapInFlight.has(key)) {
    return rosterBootstrapInFlight.get(key);
  }

  const request = (async () => {
    try {
      // slim=1：只回傳 /roster 頁用得到的資料（不含球員總表與全部交易紀錄）
      const query = `slim=1${date ? `&date=${date}` : ''}`;
      const betaRes = await fetch(`/api/league/${leagueId}/roster-bootstrap?${query}`);

      if (betaRes.ok) {
        const betaData = await betaRes.json();
        if (betaData?.success) {
          rosterBootstrapCache.set(key, { at: Date.now(), data: betaData });
          return betaData;
        }
      }

      const [overview, settings] = await Promise.all([
        getLeagueOverview(leagueId, { forceRefresh }),
        fetchLeagueSettings(leagueId),
      ]);

      const payload = {
        success: true,
        apiIntegrationBeta: false,
        overview,
        settings: settings.data || {},
      };
      rosterBootstrapCache.set(key, { at: Date.now(), data: payload });
      return payload;
    } finally {
      rosterBootstrapInFlight.delete(key);
    }
  })();

  rosterBootstrapInFlight.set(key, request);
  return request;
}

export function clearRosterBootstrapCache(leagueId) {
  if (!leagueId) return;
  for (const key of Array.from(rosterBootstrapCache.keys())) {
    if (key.startsWith(`${leagueId}|`)) rosterBootstrapCache.delete(key);
  }
  for (const key of Array.from(rosterBootstrapInFlight.keys())) {
    if (key.startsWith(`${leagueId}|`)) rosterBootstrapInFlight.delete(key);
  }
}
