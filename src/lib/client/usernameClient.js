// /api/username 的前端共用入口：全站只該透過這裡呼叫。
// 同一個登入者 5 分鐘內共用結果（記憶體＋sessionStorage，換頁、重新整理都不會再打 API），同時發出的請求合併成一次。
// 未驗證信箱的結果只放記憶體（使用者可能剛在別的分頁驗證完），登入／登出／改密碼會清掉快取。
const TTL_MS = 5 * 60 * 1000;
const STORAGE_KEY = 'username_info_v1';

const usernameCache = new Map();
const usernameInFlight = new Map();

function getCurrentUserId() {
  if (typeof document === 'undefined') return '';
  const cookie = document.cookie.split('; ').find((row) => row.startsWith('user_id='));
  return cookie?.split('=')[1] || '';
}

function readStored(userId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && saved.userId === userId && Date.now() - saved.at < TTL_MS) return saved.data;
  } catch { /* sessionStorage 不可用就當沒有 */ }
  return null;
}

function writeStored(userId, data) {
  try {
    if (data?.email_verified) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, at: Date.now(), data }));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}

async function fetchUsernameRaw() {
  const res = await fetch('/api/username', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || '讀取使用者名稱失敗');
  }
  return data;
}

// 回傳 /api/username 的原始內容：{ name, email_verified, must_change_password, is_admin, isAdmin }
export async function getUsernameInfo({ forceRefresh = false } = {}) {
  const userId = getCurrentUserId();
  if (!userId) return fetchUsernameRaw();

  if (!forceRefresh) {
    const hit = usernameCache.get(userId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
    const stored = readStored(userId);
    if (stored) {
      usernameCache.set(userId, { at: Date.now(), data: stored });
      return stored;
    }
    if (usernameInFlight.has(userId)) return usernameInFlight.get(userId);
  }

  const request = (async () => {
    try {
      const data = await fetchUsernameRaw();
      usernameCache.set(userId, { at: Date.now(), data });
      writeStored(userId, data);
      return data;
    } finally {
      usernameInFlight.delete(userId);
    }
  })();

  usernameInFlight.set(userId, request);
  return request;
}

export async function getCurrentUsername({ forceRefresh = false } = {}) {
  const userId = getCurrentUserId();
  if (!userId) {
    return null;
  }
  const data = await getUsernameInfo({ forceRefresh });
  return {
    userId,
    name: data?.name || '',
    is_admin: Boolean(data?.is_admin || data?.isAdmin),
    raw: data,
  };
}

// 其他 API（例如 navbar bootstrap）已經拿到同樣的使用者資料時，直接填入快取，省掉一次 /api/username。
// info 的欄位要和 /api/username 的回應一致：{ name, email_verified, must_change_password, is_admin }
export function primeUsernameInfo(info) {
  const userId = getCurrentUserId();
  if (!userId || !info || typeof info.name !== 'string') return;
  const isAdmin = Boolean(info.is_admin ?? info.isAdmin);
  const data = {
    name: info.name,
    email_verified: info.email_verified,
    must_change_password: Boolean(info.must_change_password),
    is_admin: isAdmin,
    isAdmin,
  };
  usernameCache.set(userId, { at: Date.now(), data });
  writeStored(userId, data);
}

export function clearUsernameCache() {
  usernameCache.clear();
  usernameInFlight.clear();
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
