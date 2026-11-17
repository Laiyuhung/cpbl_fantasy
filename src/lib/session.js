// 登入 session 簽章：user_id cookie 前端可讀也可改，所以另外發一個 httpOnly 的 session cookie，
// 內容是伺服器用密鑰對 user_id 做的 HMAC。middleware 驗證兩者相符才承認登入身分。
// 只使用 Web Crypto，讓 middleware（Edge runtime）與 API route（Node）共用同一份實作。

export const USER_COOKIE = 'user_id'
export const SESSION_COOKIE = 'session'

function getSecret() {
  // 優先用獨立的 SESSION_SECRET；沒設定時退回 service role key（同樣只存在伺服器端）
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) {
    throw new Error('SESSION_SECRET 或 SUPABASE_SERVICE_ROLE_KEY 未設定，無法簽署登入 session')
  }
  return secret
}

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
  return Array.from(new Uint8Array(signature), b => b.toString(16).padStart(2, '0')).join('')
}

export async function signUserId(userId) {
  return hmacHex(`user:${userId}`)
}

export async function verifySession(userId, signature) {
  if (!userId || !signature) return false
  const expected = await signUserId(userId)
  if (expected.length !== signature.length) return false
  // 固定時間比較，避免從回應時間推測簽章
  let diff = 0
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
  }
  return diff === 0
}
