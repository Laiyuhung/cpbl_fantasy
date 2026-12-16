import 'server-only'
import bcrypt from 'bcryptjs'
import supabase from '@/lib/server/supabaseAdmin'

// 密碼雜湊（#353）：交給資料庫的 pgcrypto 計算（supabase/migrations/20270154_password_bcrypt_in_db.sql）。
// 原因：bcryptjs 是純 JavaScript，cost 10 一次約 70～85ms CPU；Workers 免費方案每個請求只有 10ms CPU，
// 登入常被 Cloudflare 以 1102（Worker exceeded resource limits）擋下。pgcrypto 在資料庫用 C 算同樣的 bcrypt，
// 不吃 Worker 的 CPU；強度與資料表裡的雜湊格式都不變，不需要搬資料，也不會讓任何人登出。
//
// 資料庫函式還沒建立（migration 尚未執行）或暫時呼叫失敗時，退回在 Worker 用 bcryptjs 算：結果相同，只是又花 Worker 的 CPU。
// 這樣部署順序不影響登入：先部署程式、後執行 migration 也不會讓人登不進來。

export const BCRYPT_COST = 10

const isBcrypt = (h) => typeof h === 'string' && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(h)

// 帳號不存在時退回 bcryptjs 用的假雜湊（cost 10），讓回應時間和密碼錯誤差不多
const DUMMY_HASH = '$2b$10$KIRy5qf5CHz9Ilonl0wS0uaTMcoews5e28K4z4dA5YmgKG/b4nZaC'

/** 新密碼 → 要存進 managers.password 的 bcrypt 雜湊 */
export async function hashPassword(password) {
  const pw = String(password ?? '')
  try {
    const { data, error } = await supabase.rpc('password_hash', { p_password: pw })
    if (!error && isBcrypt(data)) return data
    if (error) console.error('password_hash RPC failed, falling back to bcryptjs:', error.code || error.message)
  } catch (e) {
    console.error('password_hash RPC failed, falling back to bcryptjs:', e?.message || e)
  }
  return bcrypt.hash(pw, BCRYPT_COST)
}

/**
 * 密碼是否與雜湊相符。stored 是空的（帳號不存在）也照樣算一次，回 false，讓回應時間和密碼錯誤差不多。
 * 格式錯誤一律 false，不丟錯。
 */
export async function verifyPassword(password, stored) {
  const pw = String(password ?? '')
  const hash = typeof stored === 'string' ? stored : null
  try {
    const { data, error } = await supabase.rpc('password_verify', { p_password: pw, p_hash: hash })
    if (!error && typeof data === 'boolean') return data
    if (error) console.error('password_verify RPC failed, falling back to bcryptjs:', error.code || error.message)
  } catch (e) {
    console.error('password_verify RPC failed, falling back to bcryptjs:', e?.message || e)
  }
  if (!isBcrypt(hash)) {
    await bcrypt.compare(pw, DUMMY_HASH).catch(() => {})
    return false
  }
  return bcrypt.compare(pw, hash).catch(() => false)
}
