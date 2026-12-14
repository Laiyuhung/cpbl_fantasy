import 'server-only'
import crypto from 'crypto'
import { NextResponse } from 'next/server'

// 排程／內部呼叫用的密鑰檢查（CPBL_INGEST_SECRET）。
// 比對的是兩邊的 SHA-256 摘要，用常數時間比較，不會因為「前幾個字元相同」而回應變慢。
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest()

export function secretMatches(provided, secret) {
  if (!secret || typeof provided !== 'string') return false
  return crypto.timingSafeEqual(sha(provided), sha(secret))
}

/** 通過回傳 null；不通過回傳 401 Response（沒設定密鑰也一律 401） */
export function requireCronSecret(request) {
  const secret = process.env.CPBL_INGEST_SECRET
  const header = request.headers.get('authorization') || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!secretMatches(token, secret)) {
    return NextResponse.json({ success: false, error: '未授權' }, { status: 401 })
  }
  return null
}
