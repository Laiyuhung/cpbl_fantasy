import { cleanName, normalizeEmail, isValidEmail } from '@/lib/shared/accountInput';
import { newToken, hashToken } from '@/lib/server/emailToken'
import { emailTaken } from '@/lib/server/managerByEmail';
import { requireSelf } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { sendVerificationEmail, sendEmailChangedNoticeEmail } from '@/lib/server/email';
import bcrypt from 'bcryptjs';
import { clientIp, loginLockedUntil, recordLoginFailure } from '@/lib/server/loginRateLimit';

// GET: Fetch user profile
export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const userId = searchParams.get('user_id');
        const { errorResponse: authError } = await requireSelf(userId);
        if (authError) return authError;

        if (!userId) {
            return NextResponse.json({ success: false, error: '缺少使用者 ID' }, { status: 400 });
        }

        const { data: user, error } = await supabaseAdmin
            .from('managers')
            .select('name, email_address, email_verified')
            .eq('manager_id', userId)
            .single();

        if (error) {
            console.error('Error fetching user profile:', error);
            return NextResponse.json({ success: false, error: '讀取個人資料失敗' }, { status: 500 });
        }

        return NextResponse.json({ success: true, user });
    } catch (error) {
        console.error('Unexpected error fetching profile:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

// PUT: Update user profile
export async function PUT(request) {
    try {
        const body = await request.json();
        const { user_id, name, email, currentPassword } = body;
        const { errorResponse: authError } = await requireSelf(user_id);
        if (authError) return authError;

        if (!user_id) {
            return NextResponse.json({ success: false, error: '缺少使用者 ID' }, { status: 400 });
        }

        // 1. Fetch current user data
        const { data: currentUser, error: fetchError } = await supabaseAdmin
            .from('managers')
            .select('name, email_address, password, verification_email_sent_count, last_verification_email_sent_at')
            .eq('manager_id', user_id)
            .single();

        if (fetchError) {
            console.error('Error fetching current user:', fetchError);
            return NextResponse.json({ success: false, error: '找不到這個使用者' }, { status: 404 });
        }

        const updateData = {};
        let message = '個人資料已更新';
        let emailUpdateSuccess = false;
        let mailsAfterUpdate = null; // 換信箱要寄的信：update 成功之後才寄（#211）

        // --- Handle Name Update ---
        if (name !== undefined && name !== null && name !== '') {
            const cleaned = cleanName(name);
            if (!cleaned.ok) return NextResponse.json({ success: false, error: cleaned.error }, { status: 400 });
            if (cleaned.name !== currentUser.name) updateData.name = cleaned.name;
        }

        // --- Handle Email Update ---
        const newEmail = typeof email === 'string' ? normalizeEmail(email) : '';
        // 只有大小寫不同不算換信箱
        if (email && newEmail !== String(currentUser.email_address || '').toLowerCase()) {
            if (!isValidEmail(newEmail)) {
                return NextResponse.json({ success: false, error: '電子信箱格式不正確' }, { status: 400 });
            }
            // 換信箱＝之後可以用「忘記密碼」接管帳號，所以必須再輸入一次目前的密碼（只有 session 不夠）。
            // 輸錯的次數和登入失敗共用同一組計數，避免拿著別人的 session 在這裡猜密碼。
            const ip = clientIp(request);
            const lockedUntil = await loginLockedUntil(currentUser.email_address, ip);
            if (lockedUntil && lockedUntil > new Date()) {
                return NextResponse.json({ success: false, error: '密碼輸入錯誤次數太多，請稍後再試' }, { status: 429 });
            }
            if (typeof currentPassword !== 'string' || currentPassword === '') {
                return NextResponse.json({ success: false, error: '更換信箱需要輸入目前的密碼', code: 'PASSWORD_REQUIRED' }, { status: 400 });
            }
            const passwordOk = await bcrypt.compare(currentPassword, currentUser.password || '').catch(() => false);
            if (!passwordOk) {
                await recordLoginFailure(currentUser.email_address, ip);
                return NextResponse.json({ success: false, error: '目前的密碼不正確', code: 'PASSWORD_WRONG' }, { status: 403 });
            }

            // 不分大小寫檢查有沒有別人在用（排除自己）
            let taken;
            try {
                taken = await emailTaken(supabaseAdmin, newEmail, user_id);
            } catch {
                return NextResponse.json({ success: false, error: '資料庫發生錯誤' }, { status: 500 });
            }
            if (taken) {
                return NextResponse.json({ success: false, error: '這個電子信箱已經被使用了' }, { status: 409 });
            }

            // --- Rate Limiting Logic ---
            const taiwanTime = new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' });
            const nowInTaiwan = new Date(taiwanTime);

            let currentCount = currentUser.verification_email_sent_count || 0;
            const lastSent = currentUser.last_verification_email_sent_at ? new Date(new Date(currentUser.last_verification_email_sent_at).toLocaleString('en-US', { timeZone: 'Asia/Taipei' })) : null;

            // Check if last sent was "today" in Taiwan
            const isSameDay = lastSent &&
                lastSent.getFullYear() === nowInTaiwan.getFullYear() &&
                lastSent.getMonth() === nowInTaiwan.getMonth() &&
                lastSent.getDate() === nowInTaiwan.getDate();

            if (!isSameDay) {
                currentCount = 0;
            }

            if (currentCount >= 5) {
                return NextResponse.json({ success: false, error: '今天寄出的驗證信已達上限（每天 5 封），請明天再試' }, { status: 429 });
            }

            // Prepare verification data
            const verification_token = newToken();
            const verification_token_expires = new Date();
            verification_token_expires.setHours(verification_token_expires.getHours() + 24);

            updateData.email_address = newEmail;
            updateData.email_verified = false;
            updateData.verification_token = hashToken(verification_token);
            updateData.verification_token_expires = verification_token_expires.toISOString();
            updateData.verification_email_sent_count = currentCount + 1;
            updateData.last_verification_email_sent_at = new Date().toISOString(); // Store UTC for timestamp

            message = '個人資料已更新，請到新信箱收驗證信（信件可能在垃圾郵件匣）';
            emailUpdateSuccess = true;

            // 信要等 update 成功才寄：update 可能因唯一索引（同信箱競態）失敗，
            // 那時舊信箱不該收到一封其實沒有發生的「信箱已變更」通知。
            const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpblfantasy.vercel.app';
            mailsAfterUpdate = {
                verificationLink: `${baseUrl}/verify-email?token=${verification_token}`,
                name: updateData.name || currentUser.name || 'Manager',
            };
        }

        if (Object.keys(updateData).length === 0) {
            return NextResponse.json({ success: true, message: '沒有任何變更' });
        }

        const { error } = await supabaseAdmin
            .from('managers')
            .update(updateData)
            .eq('manager_id', user_id);

        if (error) {
            // 23505：換信箱時，另一個帳號同時搶先用了這個信箱（managers_email_lower_uniq）
            if (error.code === '23505') {
                return NextResponse.json({ success: false, error: '這個電子信箱已經被使用了' }, { status: 409 });
            }
            console.error('Error updating profile:', error);
            return NextResponse.json({ success: false, error: '更新個人資料失敗' }, { status: 500 });
        }

        if (mailsAfterUpdate) {
            try {
                await sendVerificationEmail(updateData.email_address, mailsAfterUpdate.verificationLink, mailsAfterUpdate.name);
            } catch (emailError) {
                console.error('Failed to send verification email:', emailError);
            }
            // 通知舊信箱：不是本人操作時可以立刻發現
            try {
                await sendEmailChangedNoticeEmail(currentUser.email_address, currentUser.name || 'Manager', updateData.email_address);
            } catch (noticeError) {
                console.error('Failed to send email-changed notice:', noticeError);
            }
        }

        return NextResponse.json({ success: true, message });
    } catch (error) {
        console.error('Unexpected error updating profile:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
