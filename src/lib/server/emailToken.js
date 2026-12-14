import crypto from 'node:crypto'

// 信箱驗證／重設密碼連結的 token：信裡寄出的是原始 token，資料庫（managers.verification_token）只存它的 sha256。
// 這樣即使有人讀得到 managers 表（備份外洩、後台查詢），也拿不到可用的連結。
// token 是 32 位元組亂數（64 個十六進位字元），沒有被暴力猜出原文的問題，所以不需要加鹽或慢雜湊。
export const TOKEN_FORMAT = /^[0-9a-f]{64}$/

export function newToken() {
  return crypto.randomBytes(32).toString('hex')
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

export function isTokenFormat(token) {
  return typeof token === 'string' && TOKEN_FORMAT.test(token)
}
