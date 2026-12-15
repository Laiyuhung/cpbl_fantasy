import { apiFetch } from '@/lib/client/apiFetch';
const inFlightLeaguesRequests = new Map();

export async function fetchManagerLeagues(userId) {
  if (!userId) return [];

  if (inFlightLeaguesRequests.has(userId)) {
    return inFlightLeaguesRequests.get(userId);
  }

  const request = apiFetch('/api/managers/leagues', { body: { user_id: userId }, strict: false })
    .then((data) => data?.leagues || [])
    .catch((err) => {
      if (err?.status) return []; // 伺服器回了錯誤（例如未登入）：和以前一樣當作沒有聯盟
      throw err;
    })
    .finally(() => {
      inFlightLeaguesRequests.delete(userId);
    });

  inFlightLeaguesRequests.set(userId, request);
  return request;
}