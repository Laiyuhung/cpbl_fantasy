import { clientIp, mailRateLimited, MAIL_LIMITED_MESSAGE } from '@/lib/server/loginRateLimit'
import { findManagerByEmail } from '@/lib/server/managerByEmail';
import { newToken, hashToken } from '@/lib/server/emailToken'
import { NextResponse, after } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { sendVerificationEmail } from '@/lib/server/email';
import { checkDailyEmailQuota, claimDailyEmailQuota } from '@/lib/server/emailRateLimit';

export async function POST(request) {
    try {
        const { email } = await request.json();

        if (!email) {
            return NextResponse.json({ success: false, error: '請輸入電子信箱' }, { status: 400 });
        }

        // 每個 IP 每小時最多 10 次：避免有人對別人的信箱狂按，把對方當天的寄信額度用光
        if (await mailRateLimited(clientIp(request))) {
            return NextResponse.json({ success: false, error: MAIL_LIMITED_MESSAGE }, { status: 429 });
        }

        // 1. Check user status
        const { data: user, error: userError } = await findManagerByEmail(supabaseAdmin, email, 'manager_id, name, email_verified, verification_email_sent_count, last_verification_email_sent_at');

        // 回應一律中性（不透露這個信箱有沒有註冊、是否已驗證、是否超過寄信上限）
        const NEUTRAL = { success: true, message: '如果這個信箱已註冊且尚未驗證，驗證信會在幾分鐘內寄出' };
        if (userError || !user) {
            return NextResponse.json(NEUTRAL, { status: 200 });
        }

        if (user.email_verified) {
            return NextResponse.json(NEUTRAL, { status: 200 });
        }

        // 2. 每日寄信上限（台灣時間，與密碼重設信合併計算）
        const quota = checkDailyEmailQuota(user);
        if (!quota.allowed) {
            return NextResponse.json(NEUTRAL, { status: 200 });
        }

        // 3. 寫入新 token 並寄信：放到背景（回應先送出），這樣「帳號存在」與「不存在」的回應時間才一致（#178）
        after(async () => {
            try {
                // 先原子地扣今日額度：同時送來的請求只有額度內的會寄
                if (!(await claimDailyEmailQuota(supabaseAdmin, user.manager_id, quota.nextCount))) return;

                const verification_token = newToken();
                const verification_token_expires = new Date();
                verification_token_expires.setHours(verification_token_expires.getHours() + 24);

                const { error: updateError } = await supabaseAdmin
                    .from('managers')
                    .update({
                        verification_token: hashToken(verification_token),
                        verification_token_expires: verification_token_expires.toISOString()
                    })
                    .eq('manager_id', user.manager_id);

                if (updateError) {
                    console.error('Error updating verification token:', updateError);
                    return;
                }

                const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpbl-fantasy.cpblfantasy.workers.dev';
                await sendVerificationEmail(email, `${baseUrl}/verify-email?token=${verification_token}`, user.name);
            } catch (e) {
                console.error('Resend verification email failed:', e);
            }
        });

        return NextResponse.json(NEUTRAL, { status: 200 });

    } catch (error) {
        console.error('Resend verification error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤，請稍後再試' }, { status: 500 });
    }
}
