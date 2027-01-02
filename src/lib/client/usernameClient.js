import { getMyManagerId } from '@/lib/client/currentUser';
import { apiFetch } from '@/lib/client/apiFetch';
// /api/username 的前端共用入口：全站只該透過這裡呼叫。
// 同一個登入者 5 分鐘內共用結果（記憶體＋sessionStorage，換頁、重新整理都不會再打 API），同時發出的請求合併成一次。
// 未驗證信箱的結果只放記憶體（使用者可能剛在別的分頁驗證完），登入／登出／改密碼會清掉快取。
const TTL_MS = 5 * 60 * 1000;
const STORAGE_KEY = 'username_info_v1';

const usernameCache = new Map();
const usernameInFlight = new Map();

// 快取屬於哪個帳號（#563）：cookie 的登入者換了（A → B → A）就把舊帳號的記憶體與 sessionStorage 快取全部作廢，
// 不沿用最多 5 分鐘前的舊資料（A 可能已被降權）。generation 每次作廢加 1：作廢之前送出、之後才回來的請求不能回填快取。
let activeUserId = '';
let generation = 0;

function resetCache() {
  usernameCache.clear();
  usernameInFlight.clear();
  generation += 1;
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

// 每個入口先呼叫：登入者和快取的主人不同就清空，並改成新的主人
function syncActiveUser(userId) {
  if (userId === activeUserId) return;
  // 第一次（重新整理頁面後模組是全新的）沒有舊主人：不清 sessionStorage，讓同一帳號 5 分鐘內的快取照常沿用（readStored 會比對 userId）
  if (activeUserId) resetCache();
  activeUserId = userId;
}

const getCurrentUserId = getMyManagerId;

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
  return apiFetch('/api/username', { method: 'POST', strict: false, fallbackError: '讀取使用者名稱失敗' });
}

// 回傳 /api/username 的原始內容：{ name, email_verified, must_change_password, is_admin, isAdmin }
export async function getUsernameInfo({ forceRefresh = false } = {}) {
  const userId = getCurrentUserId();
  if (!userId) return fetchUsernameRaw();
  syncActiveUser(userId);
  const startedGeneration = generation;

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
      // 等回應的期間登入者換了、或快取被清掉（登出、換帳號）：這份資料可能是舊帳號的，只回給呼叫端，不寫進快取
      if (generation === startedGeneration && getCurrentUserId() === userId) {
        usernameCache.set(userId, { at: Date.now(), data });
        writeStored(userId, data);
      }
      return data;
    } finally {
      if (usernameInFlight.get(userId) === request) usernameInFlight.delete(userId);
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
// info.userId 要和「現在」cookie 的登入者一致才寫：較早送出的回應（A）在帳號切到 B 之後才回來時不能寫進 B 的快取（#563）。
export function primeUsernameInfo(info) {
  const userId = getCurrentUserId();
  if (!userId || !info || typeof info.name !== 'string') return;
  if (!info.userId || String(info.userId) !== userId) return;
  syncActiveUser(userId);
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
  resetCache();
  activeUserId = '';
}
