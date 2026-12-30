import { NextResponse } from 'next/server'
import { withApi, readJsonBody } from '@/lib/server/handler'
import { getRatingPrivacy, setRatingPrivacy } from '@/lib/server/domains/rating'

// 「不在全站積分排行顯示我」的個人設定（#484 PR 7）。只能讀、改自己的（身分取自登入 session，不收 user_id）。
//   GET   → { available, hide }：available 為 false 表示資料庫欄位還沒建（20270175），功能尚未啟用
//   PATCH { hide: boolean } → { available: true, hide }；欄位還沒建回 503「功能尚未啟用」
// 不放進 /api/user/profile：那支一次處理名稱、信箱、密碼，PUT 需要目前密碼；單一開關另開一支更單純（比照 /api/user/onboarding）。
const noStore = { 'Cache-Control': 'no-store' }

export const GET = withApi(async (_request, _context, { userId }) => (
  NextResponse.json({ success: true, ...(await getRatingPrivacy(userId)) }, { headers: noStore })
), { access: 'session', label: 'user/rating-privacy GET' })

export const PATCH = withApi(async (request, _context, { userId }) => {
  const body = await readJsonBody(request)
  return NextResponse.json({ success: true, ...(await setRatingPrivacy(userId, body?.hide)) }, { headers: noStore })
}, { access: 'session', label: 'user/rating-privacy PATCH' })
