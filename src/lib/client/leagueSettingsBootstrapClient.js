import { apiFetch } from '@/lib/client/apiFetch';
const settingsBootstrapCache = new Map();
const settingsBootstrapInFlight = new Map();

export async function getLeagueSettingsBootstrap(leagueId, { forceRefresh = false } = {}) {
  if (!leagueId) {
    throw new Error('缺少聯盟 ID');
  }

  if (!forceRefresh && settingsBootstrapCache.has(leagueId)) {
    return settingsBootstrapCache.get(leagueId);
  }

  if (!forceRefresh && settingsBootstrapInFlight.has(leagueId)) {
    return settingsBootstrapInFlight.get(leagueId);
  }

  const request = (async () => {
    try {
      try {
        const data = await apiFetch(`/api/league/${leagueId}/settings-bootstrap`, { fallbackError: '載入聯盟設定失敗' });
        settingsBootstrapCache.set(leagueId, data);
        return data;
      } catch (err) {
        // 伺服器明確回「你沒有權限編輯」時，把它的內容（isAuthorized:false、角色、訊息）交給頁面顯示；快取不存
        if (err?.data?.isAuthorized === false) return err.data;
        throw err;
      }
    } finally {
      settingsBootstrapInFlight.delete(leagueId);
    }
  })();

  settingsBootstrapInFlight.set(leagueId, request);
  return request;
}

export function clearLeagueSettingsBootstrapCache(leagueId) {
  if (!leagueId) return;
  settingsBootstrapCache.delete(leagueId);
  settingsBootstrapInFlight.delete(leagueId);
}
