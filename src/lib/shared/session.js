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

/** 密碼雜湊 → 密碼版本（雜湊本身不會進 cookie；cookie 裡只有用密鑰做的 HMAC） */
export async function passwordVersion(passwordHash) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(passwordHash || '')))
  return toHex(digest).slice(0, 16)
}

export async function signUserId(userId, version) {
  return hmacHex(`user:${userId}:${version}`)
}

// ── 密碼版本的查詢 ──────────────────────────────────────────────────────────
// 驗證過的 session 簽章在記憶體記 30 秒（避免每個請求都問資料庫）；沒看過的簽章一律現場問一次資料庫。
// 所以：剛登入、剛換發的新 session 馬上可用；改密碼後，舊 session 在「改密碼的那個 server instance」立刻失效，
// 其他 instance 最多 30 秒後也會失效。簽章驗證失敗的結果記 5 秒，避免有人用亂湊的簽章狂打資料庫。
const OK_TTL_MS = 30 * 1000
const FAIL_TTL_MS = 5 * 1000
let lastConfigLog = 0
const UNAVAILABLE_TTL_MS = 2 * 1000
const STALE_VERSION_OK_MS = 10 * 60 * 1000 // 資料庫暫時查不到時，最多沿用這麼久以前查到的密碼版本
const checked = new Map() // `${userId}:${signature}` → { until, ok }
const lastVersion = new Map() // userId → { at, version }

/** 這個 server instance 剛改了某人的密碼：清掉他所有已驗證的 session 記錄 */
export function rememberSessionVersion(userId, version) {
  const id = String(userId)
  for (const k of checked.keys()) if (k.startsWith(id + ':')) checked.delete(k)
  lastVersion.set(id, { at: Date.now(), version })
}

// 回傳 { version } 或 { unavailable: true }。
//   · 查到帳號：{ version: 密碼版本 }；查到「沒有這個帳號」：{ version: null }（真的無效）
//   · 資料庫逾時／出錯：有不太舊的結果就沿用；沒有就回 unavailable —— 這不代表 session 無效，呼叫端不能因此把使用者登出
async function fetchVersion(id) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (url && key) {
    try {
      const res = await fetch(`${url}/rest/v1/managers?manager_id=eq.${id}&select=password`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(3000), // 逾時就走下面「沿用舊結果」的流程
      })
      if (res.ok) {
        const rows = await res.json()
        const version = rows?.[0] ? await passwordVersion(rows[0].password) : null
        lastVersion.set(id, { at: Date.now(), version })
        return { version }
      }
    } catch { /* 往下沿用舊結果 */ }
  }
  const last = lastVersion.get(id)
  if (last && Date.now() - last.at < STALE_VERSION_OK_MS) return { version: last.version }
  return { unavailable: true }
}

/**
 * 'valid'       簽章正確
 * 'invalid'     簽章不符，或帳號不存在／密碼已改（要登出）
 * 'unavailable' 資料庫暫時查不到而且沒有可沿用的結果（冷啟動＋資料庫慢）：無法判斷，**不要**把使用者登出
 */
export async function verifySessionState(userId, signature) {
  if (!userId || !signature) return 'invalid'
  const id = String(userId)
  if (!/^[0-9a-f-]{36}$/i.test(id)) return 'invalid'
  const key = `${id}:${signature}`
  const hit = checked.get(key)
  if (hit && hit.until > Date.now()) return hit.state

  const { version, unavailable } = await fetchVersion(id)
  if (unavailable) {
    // 短暫記住（2 秒）避免資料庫慢的時候每個請求都再等 3 秒；不記成無效
    if (checked.size > 5000) checked.clear()
    checked.set(key, { until: Date.now() + UNAVAILABLE_TTL_MS, state: 'unavailable' })
    return 'unavailable'
  }
  let ok = false
  if (version) {
    let expected
    try {
      expected = await signUserId(id, version)
    } catch (e) {
      // 設定錯誤（正式環境沒有設定 SESSION_SECRET）：不能讓每個請求（含 /login）都 500。
      // 當作「無法判斷」→ 這次請求視為訪客、不刪 cookie；錯誤記到 log（每分鐘最多一次）。
      if (Date.now() - lastConfigLog > 60_000) { lastConfigLog = Date.now(); console.error('[session] 無法驗證 session：', e?.message) }
      return 'unavailable'
    }
    if (expected.length === signature.length) {
      // 固定時間比較，避免從回應時間推測簽章
      let diff = 0
      for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
      ok = diff === 0
    }
  }
  if (checked.size > 5000) checked.clear()
  const state = ok ? 'valid' : 'invalid'
  checked.set(key, { until: Date.now() + (ok ? OK_TTL_MS : FAIL_TTL_MS), state })
  return state
}

export async function verifySession(userId, signature) {
  return (await verifySessionState(userId, signature)) === 'valid'
}

// 測試用：清掉記憶體裡的驗證結果與密碼版本
export function _resetSessionCaches() { checked.clear(); lastVersion.clear() }
