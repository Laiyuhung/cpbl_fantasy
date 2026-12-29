import { apiFetch } from '@/lib/client/apiFetch';
let createLeagueDisabledCache = null;
let createLeagueDisabledPromise = null;

export async function getCreateLeagueDisabled({ forceRefresh = false } = {}) {
  if (!forceRefresh && createLeagueDisabledCache !== null) {
    return createLeagueDisabledCache;
  }

  if (!forceRefresh && createLeagueDisabledPromise) {
    return createLeagueDisabledPromise;
  }

  createLeagueDisabledPromise = apiFetch('/api/system-settings/create-league', { strict: false })
    .then((data) => {
      const disabled = Boolean(data?.success && data?.disabled);
      createLeagueDisabledCache = disabled;
      return disabled;
    })
    .catch(() => {
      return false;
    })
    .finally(() => {
      createLeagueDisabledPromise = null;
    });

  return createLeagueDisabledPromise;
}

// 建立／續開聯盟的日期截止、加入公開聯盟的入口時間（#507）：取自公開的 /api/league-settings/start-dates。
// 讀不到時回 null，畫面照常顯示入口（真正的把關在伺服器端），所以這裡只用來收掉入口、不是安全判斷。
let createCutoffCache = null;
let createCutoffPromise = null;

export async function getCreateCutoff({ forceRefresh = false } = {}) {
  if (!forceRefresh && createCutoffCache !== null) return createCutoffCache;
  if (!forceRefresh && createCutoffPromise) return createCutoffPromise;

  createCutoffPromise = apiFetch('/api/league-settings/start-dates', { strict: false })
    .then((data) => {
      if (!data?.success) return null;
      const cutoff = {
        closed: Boolean(data.closed),
        pastLastOption: Boolean(data.pastLastOption),
        cutoffDate: data.cutoffDate || null,
        lastOptionDate: data.lastOptionDate || null,
        daysLeft: Number.isFinite(data.daysLeft) ? data.daysLeft : 0,
        reason: data.closedReason || 'open',
      };
      createCutoffCache = cutoff;
      return cutoff;
    })
    .catch(() => null)
    .finally(() => {
      createCutoffPromise = null;
    });

  return createCutoffPromise;
}