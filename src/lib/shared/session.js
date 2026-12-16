// 登入 session 簽章：user_id cookie 前端可讀也可改，所以另外發一個 httpOnly 的 session cookie，
// 內容是伺服器用密鑰對「user_id＋密碼版本」做的 HMAC。middleware 驗證兩者相符才承認登入身分。
// 「密碼版本」是目前密碼雜湊的 SHA-256 前 16 碼：改密碼（或管理員重設、忘記密碼重設）之後版本就變了，
// 所有裝置上舊的 session 簽章立刻失效，必須重新登入。
// 只使用 Web Crypto 與 fetch，讓 middleware（Edge runtime）與 API route（Node）共用同一份實作。

export const USER_COOKIE = 'user_id'
export const SESSION_COOKIE = 'session'

// 簽章金鑰：正式環境一定要設 SESSION_SECRET（至少 32 個字元），沒設就直接報錯，不再退回 service role key，
// 免得一個金鑰同時管資料庫權限與登入簽章。本機開發與測試（NODE_ENV 不是 production）才允許退回 service role key。
export const MIN_SECRET_LENGTH = 32
export function getSessionSecret() {
  const secret = process.env.SESSION_SECRET
  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret.length < MIN_SECRET_LENGTH) {
      throw new Error(`SESSION_SECRET 未設定或太短（正式環境至少 ${MIN_SECRET_LENGTH} 個字元），無法簽署登入 session`)
    }
    return secret
  }
  const fallback = secret || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!fallback) throw new Error('SESSION_SECRET 或 SUPABASE_SERVICE_ROLE_KEY 未設定，無法簽署登入 session')
  return fallback
}
const getSecret = getSessionSecret

const toHex = (buf) => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')

async function hmacHex(message) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(getSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return toHex(signature)
}

/**
 * 密碼雜湊 → 密碼版本（雜湊本身不會進 cookie；cookie 裡只有用密鑰做的 HMAC）。
 * 從舊 bcrypt 自動換成 PBKDF2 的雜湊結尾帶著 `$v=<換新前的版本>`（#353，見 server/passwordHash.js）：
 * 直接用那個版本，換格式才不會讓其他裝置的 session 失效。使用者自己改密碼時不帶這段，版本照常改變。
 */
export async function passwordVersion(passwordHash) {
  const kept = /^pbkdf2-sha256\$[^$]+\$[^$]+\$[^$]+\$v=([0-9a-f]{16})$/.exec(String(passwordHash || ''))
  if (kept) return kept[1]
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(passwordHash || '')))
  return toHex(digest).slice(0, 16)
}

// 舊格式簽章（沒有簽發時間）。新 session 一律用下面的 issueSession；這個只用來驗證過渡期內的舊 cookie 與測試。
export async function signUserId(userId, version) {
  return hmacHex(`user:${userId}:${version}`)
}

// ── 有效期限與換發（#131）─────────────────────────────────────────────────────
// 新格式（v2）：`v2.<簽發時間（秒）>.<簽章>`，簽章是 HMAC(session:v2:使用者:密碼版本:session 世代:簽發時間)。
//   · 簽發時間在簽章裡，改不了；超過 SESSION_MAX_AGE_SEC（半年）就失效。
//   · 滑動式：有效的 session 簽發超過 SESSION_REFRESH_AFTER_SEC（7 天）之後，下一個請求會換發新的（middleware 寫進 cookie），
//     所以常用的人不會被登出，閒置超過半年才需要重新登入。
//   · session 世代（managers.session_epoch）在簽章裡：「登出其他所有裝置」把世代加 1，所有舊 session 立刻失效（#132）。
// 舊格式（沒有時間的 64 碼十六進位簽章，HMAC(user:id:密碼版本)）：過渡期內照常接受並換發成新格式，
//   LEGACY_ACCEPT_UNTIL_MS 之後一律視為無效（之後才可以刪掉這段相容程式）。
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 180
export const SESSION_REFRESH_AFTER_SEC = 60 * 60 * 24 * 7
export const LEGACY_ACCEPT_UNTIL_MS = Date.parse('2027-01-31T00:00:00Z')
const CLOCK_SKEW_SEC = 300

async function signSessionV2(userId, version, epoch, iat) {
  return hmacHex(`session:v2:${userId}:${version}:${epoch}:${iat}`)
}

/** 簽發 session cookie 的值（登入、改密碼、登出其他裝置、滑動換發都用這個） */
export async function issueSession(userId, version, epoch = 0, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000)
  return `v2.${iat}.${await signSessionV2(String(userId), version, Number(epoch) || 0, iat)}`
}

/** 解析 cookie 的值：{ kind: 'v2', iat, sig } | { kind: 'legacy', sig } | null */
export function parseSession(value) {
  const s = String(value ?? '')
  const m = /^v2\.(\d{1,12})\.([0-9a-f]{64})$/.exec(s)
  if (m) return { kind: 'v2', iat: Number(m[1]), sig: m[2] }
  if (/^[0-9a-f]{64}$/.test(s)) return { kind: 'legacy', sig: s }
  return null
}

/** cookie 屬性（user_id 與 session 共用；有效期限與 session 一致） */
export function sessionCookieOptions({ httpOnly }) {
  return {
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
    secure: process.env.NODE_ENV === 'production', // 正式環境只透過 HTTPS(TLS) 傳送
    sameSite: 'lax', // 擋掉跨站請求夾帶 cookie（CSRF）
    httpOnly,
  }
}

// 固定時間比較，避免從回應時間推測簽章
function sameHex(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ── 密碼版本與 session 世代的查詢 ─────────────────────────────────────────────
// 驗證過的 session 簽章在記憶體記 30 秒（避免每個請求都問資料庫）；沒看過的簽章一律現場問一次資料庫。
// 所以：剛登入、剛換發的新 session 馬上可用；改密碼或「登出其他所有裝置」後，舊 session 在「操作的那個 server instance」立刻失效，
// 其他 instance 最多 30 秒後也會失效。簽章驗證失敗的結果記 5 秒，避免有人用亂湊的簽章狂打資料庫。
const OK_TTL_MS = 30 * 1000
const FAIL_TTL_MS = 5 * 1000
let lastConfigLog = 0
const UNAVAILABLE_TTL_MS = 2 * 1000
const STALE_VERSION_OK_MS = 10 * 60 * 1000 // 資料庫暫時查不到時，最多沿用這麼久以前查到的密碼版本
const MAX_ENTRIES = 5000
const MISMATCH_REFETCH_PER_USER_PER_SEC = 3 // 同一個使用者每秒最多因「簽章對不上」重查這麼多次（偽造簽章的流量上限）；超過的當 unavailable，不是 invalid
const LOOKUP_BUDGET_PER_SEC = 100 // 每個 instance 每秒最多對資料庫做這麼多次「沒快取過的使用者」查詢；超過的當作暫時查不到（不登出）
const checked = new Map() // `${userId}:${cookie 值}` → { until, state }
const mismatchRefetch = new Map() // userId → { sec, n }
const lastVersion = new Map() // userId → { at, version, epoch }（#236：正常路徑也用它：同一個使用者不論帶幾種簽章，30 秒內最多查一次）
let budgetWindow = 0
let budgetUsed = 0

// Map 依插入順序：滿了就刪最舊的一筆，不要整個清空（#236：以前清空會讓所有正常使用者同時重查資料庫）
function setBounded(map, key, value) {
  if (map.has(key)) map.delete(key)
  else if (map.size >= MAX_ENTRIES) map.delete(map.keys().next().value)
  map.set(key, value)
}
function takeMismatchRefetch(id, nowMs) {
  const sec = Math.floor(nowMs / 1000)
  const cur = mismatchRefetch.get(id)
  const n = cur && cur.sec === sec ? cur.n + 1 : 1
  setBounded(mismatchRefetch, id, { sec, n })
  return n <= MISMATCH_REFETCH_PER_USER_PER_SEC
}
function takeLookupToken(nowMs) {
  const w = Math.floor(nowMs / 1000)
  if (w !== budgetWindow) { budgetWindow = w; budgetUsed = 0 }
  return ++budgetUsed <= LOOKUP_BUDGET_PER_SEC
}

/** 這個 server instance 剛改了某人的密碼或 session 世代：清掉他所有已驗證的 session 記錄 */
export function rememberSessionVersion(userId, version, epoch = 0) {
  const id = String(userId)
  for (const k of checked.keys()) if (k.startsWith(id + ':')) checked.delete(k)
  setBounded(lastVersion, id, { at: Date.now(), version, epoch: Number(epoch) || 0 })
}

async function restManager(id, select) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return fetch(`${url}/rest/v1/managers?manager_id=eq.${id}&select=${select}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(3000), // 逾時就走下面「沿用舊結果」的流程
  })
}

// 回傳 { version, epoch } 或 { unavailable: true }。
//   · 查到帳號：{ version: 密碼版本, epoch: session 世代 }；查到「沒有這個帳號」：{ version: null }（真的無效）
//   · 資料庫逾時／出錯：有不太舊的結果就沿用；沒有就回 unavailable —— 這不代表 session 無效，呼叫端不能因此把使用者登出
//   strict：簽章對不上時的重查。不能沿用舊結果（舊結果就是剛才對不上的那份）：額度用完或查不到都回 unavailable，絕不因此判 invalid
async function fetchVersion(id, { strict = false } = {}) {
  if (strict && !takeLookupToken(Date.now())) return { unavailable: true }
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && (strict || takeLookupToken(Date.now()))) {
    try {
      let res = await restManager(id, 'password,session_epoch')
      // 400：資料庫還沒套用 session_epoch 欄位的 migration → 只查密碼，世代視為 0（部署順序不會把大家登出）
      if (res.status === 400) res = await restManager(id, 'password')
      if (res.ok) {
        const rows = await res.json()
        const version = rows?.[0] ? await passwordVersion(rows[0].password) : null
        const epoch = Number(rows?.[0]?.session_epoch) || 0
        setBounded(lastVersion, id, { at: Date.now(), version, epoch })
        return { version, epoch }
      }
    } catch { /* 往下沿用舊結果 */ }
  }
  if (strict) return { unavailable: true }
  const last = lastVersion.get(id)
  if (last && Date.now() - last.at < STALE_VERSION_OK_MS) return { version: last.version, epoch: last.epoch }
  return { unavailable: true }
}

/**
 * 檢查 session cookie，回傳 { state, refresh }：
 *   state 'valid'       簽章正確、沒過期
 *         'invalid'     簽章不符、過期、帳號不存在、密碼已改、世代不同（要登出）
 *         'unavailable' 資料庫暫時查不到而且沒有可沿用的結果（冷啟動＋資料庫慢）：無法判斷，**不要**把使用者登出
 *   refresh：有效、而且該換發時（舊格式，或簽發超過 7 天）給一個新的 cookie 值，呼叫端（middleware）寫進 cookie；否則 null
 */
export async function inspectSession(userId, value, { nowMs = Date.now() } = {}) {
  const none = (state) => ({ state, refresh: null })
  if (!userId || !value) return none('invalid')
  const id = String(userId)
  if (!/^[0-9a-f-]{36}$/i.test(id)) return none('invalid')
  const parsed = parseSession(value)
  if (!parsed) return none('invalid')

  const nowSec = Math.floor(nowMs / 1000)
  if (parsed.kind === 'legacy' && nowMs >= LEGACY_ACCEPT_UNTIL_MS) return none('invalid')
  if (parsed.kind === 'v2' && (nowSec - parsed.iat > SESSION_MAX_AGE_SEC || parsed.iat - nowSec > CLOCK_SKEW_SEC)) return none('invalid')
  const needsRefresh = parsed.kind === 'legacy' || nowSec - parsed.iat > SESSION_REFRESH_AFTER_SEC

  const key = `${id}:${value}`
  const hit = checked.get(key)
  let state
  if (hit && hit.until > nowMs) {
    state = hit.state
  } else {
    // #236：密碼版本以使用者為單位快取 30 秒；簽章只需要「版本＋本機 HMAC」，所以同一個使用者帶任何簽章都不會多查資料庫
    let cached = lastVersion.get(id)
    let fromCache = !!(cached && nowMs - cached.at < OK_TTL_MS)
    let ok = false
    for (let attempt = 0; attempt < 2; attempt++) {
      const { version, epoch, unavailable } = fromCache ? cached : await fetchVersion(id, { strict: attempt > 0 })
      if (unavailable) {
        // 短暫記住（2 秒）避免資料庫慢的時候每個請求都再等 3 秒；不記成無效
        setBounded(checked, key, { until: nowMs + UNAVAILABLE_TTL_MS, state: 'unavailable' })
        return none('unavailable')
      }
      ok = false
      if (version) {
        let expected
        try {
          expected = parsed.kind === 'legacy' ? await signUserId(id, version) : await signSessionV2(id, version, epoch, parsed.iat)
        } catch (e) {
          // 設定錯誤（正式環境沒有設定 SESSION_SECRET）：不能讓每個請求（含 /login）都 500。
          // 當作「無法判斷」→ 這次請求視為訪客、不刪 cookie；錯誤記到 log（每分鐘最多一次）。
          if (nowMs - lastConfigLog > 60_000) { lastConfigLog = nowMs; console.error('[session] 無法驗證 session：', e?.message) }
          return none('unavailable')
        }
        ok = sameHex(expected, parsed.sig)
      }
      // 對不上、而且用的是快取：可能是別的 instance（或 middleware 與 route 各自的快取）剛改了密碼／換發了新 session，
      // 不論快取多新都重查一次。受「每使用者每秒」與「每 instance 每秒」兩層額度限制，用完回 unavailable（視為訪客、不刪 cookie）
      if (ok || !fromCache) break
      if (!takeMismatchRefetch(id, Date.now())) {
        setBounded(checked, key, { until: nowMs + UNAVAILABLE_TTL_MS, state: 'unavailable' })
        return none('unavailable')
      }
      fromCache = false
    }
    state = ok ? 'valid' : 'invalid'
    setBounded(checked, key, { until: nowMs + (ok ? OK_TTL_MS : FAIL_TTL_MS), state })
  }

  if (state !== 'valid' || !needsRefresh) return none(state)
  const last = lastVersion.get(id)
  if (!last || !last.version) return none(state) // 沒有版本資料就這次不換發（下次請求再試）
  try {
    return { state, refresh: await issueSession(id, last.version, last.epoch, nowMs) }
  } catch {
    return none(state)
  }
}

export async function verifySessionState(userId, value) {
  return (await inspectSession(userId, value)).state
}

export async function verifySession(userId, value) {
  return (await verifySessionState(userId, value)) === 'valid'
}

// 測試用：清掉記憶體裡的驗證結果與密碼版本
export function _resetSessionCaches() { checked.clear(); lastVersion.clear(); mismatchRefetch.clear() }
