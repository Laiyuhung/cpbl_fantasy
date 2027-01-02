// leagueRead 領域的前端 API 模組：各頁面的 bootstrap（一次取回頁面需要的資料）與聯盟總覽。
// 底層一律用 apiFetch（序列化、逾時、錯誤訊息、登入失效處理都在那裡）；這裡只描述「打哪支、帶什麼」與頁面間共用的快取。
// 原本分散在 src/lib/client/*BootstrapClient.js 與 leagueOverviewClient.js（#320 搬來這裡）。
import { apiFetch } from '@/lib/client/apiFetch';
import { primeUsernameInfo } from '@/lib/client/usernameClient';
import { getMyManagerId } from '@/lib/client/currentUser';

// ───────────── 首頁（/api/home/bootstrap） ─────────────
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

// 記錄「看過新手引導了」（失敗不影響使用：呼叫端自己決定要不要重試）。同時更新首頁快取，回到首頁不會再跳出引導。
export async function markOnboardingSeen() {
  await apiFetch('/api/user/onboarding', { method: 'POST', body: {}, fallbackError: '記錄失敗' });
  if (homeBootstrapCache?.user) homeBootstrapCache = { ...homeBootstrapCache, user: { ...homeBootstrapCache.user, onboarding_seen: true } };
}

export function clearHomeBootstrapCache() {
  homeBootstrapCache = null;
  homeBootstrapPromise = null;
}

// ───────────── 導覽列（/api/navbar/bootstrap） ─────────────
const navbarBootstrapCache = {
  data: null,
  inFlight: null,
  seq: 0,       // 最後一次送出的請求序號（見 getNavbarBootstrap）
  fetchedAt: 0, // data 從伺服器讀回來的時間（側欄用來判斷快取有多舊，見 navbarLeaguesRefresh.js）
};

export async function getNavbarBootstrap({ forceRefresh = false } = {}) {
  if (!forceRefresh && navbarBootstrapCache.data) {
    return navbarBootstrapCache.data;
  }

  if (!forceRefresh && navbarBootstrapCache.inFlight) {
    return navbarBootstrapCache.inFlight;
  }

  // forceRefresh 可能和還沒回來的舊請求重疊（例如側欄重讀遇上 auth-changed）：只有最後送出的那個能寫快取，
  // 舊請求比較晚回來也不會把快取改回舊資料；clearNavbarBootstrapCache（登出）之後回來的也不寫。
  navbarBootstrapCache.seq += 1;
  const seq = navbarBootstrapCache.seq;
  const request = apiFetch('/api/navbar/bootstrap', { fallbackError: '讀取導覽列資料失敗' })
    .then((data) => {
      // 回應裡的使用者和「現在」cookie 的登入者不同（帳號在等回應時切換了）：不寫快取，否則新帳號會讀到舊帳號的資料（#563）
      const ownerId = data?.user?.userId ? String(data.user.userId) : '';
      const sameUser = !ownerId || ownerId === getMyManagerId();
      if (seq === navbarBootstrapCache.seq && sameUser) {
        navbarBootstrapCache.data = data;
        navbarBootstrapCache.fetchedAt = Date.now();
        // 同一份使用者資料順便填進 /api/username 的快取，之後各頁不必再打一次
        if (data.user && data.user.must_change_password !== undefined) primeUsernameInfo(data.user);
      }
      return data;
    })
    .finally(() => {
      if (navbarBootstrapCache.inFlight === request) navbarBootstrapCache.inFlight = null;
    });

  navbarBootstrapCache.inFlight = request;
  return request;
}

export function clearNavbarBootstrapCache() {
  navbarBootstrapCache.data = null;
  navbarBootstrapCache.inFlight = null;
  navbarBootstrapCache.fetchedAt = 0;
  navbarBootstrapCache.seq += 1;
}

// 快取中那份導覽列資料是什麼時候讀到的（沒有快取回 0）
export function getNavbarBootstrapFetchedAt() {
  return navbarBootstrapCache.data ? navbarBootstrapCache.fetchedAt : 0;
}

// ───────────── 聯盟總覽（/api/league/[id]/overview-bootstrap，非成員改讀 /api/league/[id]） ─────────────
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

// 總攬頁在選秀前輪詢聯盟狀態（#502）：只打極輕量的 /status，不重讀整個總覽。
// 讀到新狀態順便寫回 overviewCache，站內換頁再回來才不會看到舊狀態（沒有快取就不用處理）。
export async function fetchLeagueStatusOnly(leagueId) {
  if (!leagueId) throw new Error('缺少 leagueId');
  const data = await apiFetch(`/api/league/${leagueId}/status`, { fallbackError: '讀取聯盟狀態失敗', cache: 'no-store', timeoutMs: 8000 });
  const status = typeof data?.status === 'string' ? data.status : null;
  if (status) setCachedOverviewStatus(leagueId, status);
  return status;
}

export function setCachedOverviewStatus(leagueId, status) {
  const cached = overviewCache.get(leagueId);
  if (cached && cached.status !== status) overviewCache.set(leagueId, { ...cached, status });
}

export function clearLeagueOverviewCache(leagueId) {
  if (!leagueId) return;
  overviewCache.delete(leagueId);
  overviewInFlight.delete(leagueId);
}

// ───────────── 聯盟設定頁（/api/league/[id]/settings-bootstrap） ─────────────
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

// ───────────── 球員頁（/api/league/[id]/players-bootstrap） ─────────────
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

// ───────────── 陣容頁（/api/league/[id]/roster-bootstrap） ─────────────
// 快取只留一小段時間：同一次進頁面時，layout 預先載入與頁面本身共用同一份；
// 但從別頁（異動球員後）回來時不會看到舊陣容。
const ROSTER_CACHE_TTL_MS = 20 * 1000;
const rosterBootstrapCache = new Map(); // key -> { at, data }
const rosterBootstrapInFlight = new Map();

// 網址帶 ?date=YYYY-MM-DD 時，用該日期當預設日期（後端會檢查是否在賽程內）
function getRequestedDate() {
  if (typeof window === 'undefined') return '';
  const value = new URLSearchParams(window.location.search).get('date') || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

export async function getRosterBootstrap(leagueId, { forceRefresh = false } = {}) {
  if (!leagueId) {
    throw new Error('缺少 leagueId');
  }

  const date = getRequestedDate();
  const key = `${leagueId}|${date}`;

  const cached = rosterBootstrapCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.at < ROSTER_CACHE_TTL_MS) {
    return cached.data;
  }

  if (!forceRefresh && rosterBootstrapInFlight.has(key)) {
    return rosterBootstrapInFlight.get(key);
  }

  const request = (async () => {
    try {
      // slim=1：只回傳 /roster 頁用得到的資料（不含球員總表與全部交易紀錄）
      const data = await apiFetch(`/api/league/${leagueId}/roster-bootstrap`, { query: { slim: 1, date }, fallbackError: '讀取名單資料失敗' });
      rosterBootstrapCache.set(key, { at: Date.now(), data });
      return data;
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
