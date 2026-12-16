import 'server-only'
import bcrypt from 'bcryptjs'
import { passwordVersion } from '@/lib/shared/session'

// 密碼雜湊（#353）：改用 Web Crypto 的 PBKDF2-SHA256。
// 原因：bcryptjs 是純 JavaScript，cost 10 一次比對約 70～85ms CPU；Workers 免費方案每個請求只有 10ms CPU，
// 登入時常被 Cloudflare 以 1102（Worker exceeded resource limits）擋下。PBKDF2 由平台原生實作，同樣強度花的 CPU 少很多。
//
// 儲存格式：pbkdf2-sha256$<迭代次數>$<salt（base64）>$<雜湊（base64）>[$v=<密碼版本>]
//   · 迭代次數寫在字串裡：之後要調整 PBKDF2_ITERATIONS，舊雜湊照樣驗得過，下次登入再自動換成新次數。
//   · $v=…：只有「從舊格式自動換新」時才有，保存換新前的密碼版本（見 session.js 的 passwordVersion），
//     這樣換格式不會讓使用者其他裝置上的登入失效。使用者自己改密碼時不帶這段，版本照常改變、其他裝置登出。
// 舊帳號的 bcrypt 雜湊（$2a$／$2b$／$2y$ 開頭）仍可驗證；登入成功時 login route 會用 rehashIfNeeded 換成新格式。

export const PBKDF2_ITERATIONS = 30_000 // 本機實測約 4ms；Workers 的 PBKDF2 上限是 100,000 次
const SALT_BYTES = 16
const KEY_BITS = 256
const PREFIX = 'pbkdf2-sha256'
const FORMAT = /^pbkdf2-sha256\$(\d{1,7})\$([A-Za-z0-9+/]+={0,2})\$([A-Za-z0-9+/]+={0,2})(?:\$v=[0-9a-f]{16})?$/
const MAX_ITERATIONS = 100_000

const enc = new TextEncoder()
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes))
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, KEY_BITS)
  return new Uint8Array(bits)
}

// 長度相同時逐位元組比較，不因第一個不同的位元組提早結束
function sameBytes(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

const isBcrypt = (stored) => /^\$2[aby]\$\d{2}\$/.test(String(stored || ''))

/** 新密碼 → 要存進 managers.password 的字串。keepVersion：從舊格式換新時保留原本的密碼版本 */
export async function hashPassword(password, { keepVersion } = {}) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const dk = await derive(password, salt, PBKDF2_ITERATIONS)
  const base = `${PREFIX}$${PBKDF2_ITERATIONS}$${toB64(salt)}$${toB64(dk)}`
  return keepVersion && /^[0-9a-f]{16}$/.test(keepVersion) ? `${base}$v=${keepVersion}` : base
}

/** 密碼是否與儲存的雜湊相符（新格式與舊的 bcrypt 都可以）；格式不對一律 false，不丟錯 */
export async function verifyPassword(password, stored) {
  const s = String(stored || '')
  if (isBcrypt(s)) return bcrypt.compare(String(password ?? ''), s).catch(() => false)
  const m = FORMAT.exec(s)
  if (!m) return false
  const iterations = Number(m[1])
  if (!iterations || iterations > MAX_ITERATIONS) return false
  try {
    const expected = fromB64(m[3])
    const actual = await derive(password ?? '', fromB64(m[2]), iterations)
    return sameBytes(actual, expected)
  } catch {
    return false
  }
}

/** 這個雜湊是不是該換成目前的格式（舊 bcrypt，或迭代次數不是目前的設定） */
export function needsRehash(stored) {
  const m = FORMAT.exec(String(stored || ''))
  return !m || Number(m[1]) !== PBKDF2_ITERATIONS
}

// 帳號不存在時用來「假裝比對一次」的雜湊，讓回應時間和密碼錯誤差不多（與真的帳號用同一種演算法與次數）
let dummyHash
export async function verifyDummy(password) {
  dummyHash ??= await hashPassword('dummy-password-for-timing')
  await verifyPassword(password, dummyHash)
  return false
}

/**
 * 登入成功後呼叫：雜湊是舊格式就換成新格式並寫回資料庫（只在密碼沒被改過時才寫，條件式更新）。
 * 換新時保留原本的密碼版本，所以其他裝置不會被登出。失敗只記錄，不影響這次登入。
 * update(stored, next)：實際寫資料庫的函式（由呼叫端提供），回傳 { error }。
 */
export async function rehashIfNeeded(password, stored, update) {
  if (!needsRehash(stored)) return false
  try {
    const next = await hashPassword(password, { keepVersion: await passwordVersion(stored) })
    const { error } = (await update(stored, next)) || {}
    if (error) { console.error('Password rehash failed:', error); return false }
    return true
  } catch (e) {
    console.error('Password rehash failed:', e)
    return false
  }
}
