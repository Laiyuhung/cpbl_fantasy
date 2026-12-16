import { clientIp, mailRateLimited, MAIL_LIMITED_MESSAGE } from '@/lib/server/loginRateLimit'
import { findManagerByEmail } from '@/lib/server/managerByEmail'
import { newToken, hashToken, isTokenFormat } from '@/lib/server/emailToken'
import { NextResponse, after } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { sendPasswordResetLinkEmail } from '@/lib/server/email'
import { checkDailyEmailQuota, claimDailyEmailQuota } from '@/lib/server/emailRateLimit'

// 忘記密碼：寄一封「重設連結」，由本人點開後自己設定新密碼。
//   * 不會改動現有密碼（舊版會立刻把密碼改成臨時密碼，任何人知道你的 email 就能把你鎖在外面）；
//   * 不論信箱有沒有註冊、有沒有超過寄信上限，回應一律相同，避免被拿來探測「這個 email 有沒有註冊」。
// 連結的 token 存在 managers.verification_token，加上 'pwreset:' 前綴，和信箱驗證的 token 區分開來。
const RESET_TOKEN_PREFIX = 'pwreset:'
const RESET_TTL_MINUTES = 60

const NEUTRAL = { ok: true, message: '如果這個信箱已經註冊，重設連結會在幾分鐘內寄到你的信箱（連結 1 小時內有效）。' }

export async function POST(request) {
  try {
    const { email } = await request.json()
    if (!email || typeof email !== 'string') {
      return NextResponse.json({ success: false, error: '請輸入電子信箱' }, { status: 400 })
    }

    // 每個 IP 每小時最多 10 次：避免有人對別人的信箱狂按，把對方當天的寄信額度用光
    if (await mailRateLimited(clientIp(request))) {
      return NextResponse.json({ success: false, error: MAIL_LIMITED_MESSAGE }, { status: 429 })
    }

    const { data } = await findManagerByEmail(supabaseAdmin, email, 'manager_id, email_address, name, verification_email_sent_count, last_verification_email_sent_at')

    if (!data) return NextResponse.json(NEUTRAL)

    // 每日寄信上限（與驗證信合併計算）：避免有人對同一信箱狂按，灌爆對方信箱
    const quota = checkDailyEmailQuota(data)
    if (!quota.allowed) return NextResponse.json(NEUTRAL)

    // 寫入 token 與寄信放到背景（回應先送出）：「帳號存在」與「不存在」兩條路徑的回應時間才不會差一次資料庫更新＋寄信，
    // 別人無法從回應時間判斷哪些信箱有註冊（#178）。
    after(async () => {
      try {
        // 先原子地扣今日額度：同時送來的請求只有額度內的會寄（先讀再寫會被同時的請求一起穿過）
        if (!(await claimDailyEmailQuota(supabaseAdmin, data.manager_id, quota.nextCount))) return

        const token = newToken()
        const expires = new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000)

        const { error: updErr } = await supabaseAdmin
          .from('managers')
          .update({
            verification_token: RESET_TOKEN_PREFIX + hashToken(token),
            verification_token_expires: expires.toISOString(),
          })
          .eq('manager_id', data.manager_id)

        if (updErr) {
          console.error('Password reset token error:', updErr)
          return
        }

        const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpbl-fantasy.cpblfantasy.workers.dev'
        await sendPasswordResetLinkEmail(data.email_address, data.name, `${baseUrl}/reset-password?token=${token}`)
      } catch (e) {
        console.error('Password reset email failed:', e)
      }
    })

    return NextResponse.json(NEUTRAL)
  } catch (e) {
    console.error('Forgot password error:', e)
    return NextResponse.json({ success: false, error: '伺服器發生錯誤，請稍後再試' }, { status: 500 })
  }
}
