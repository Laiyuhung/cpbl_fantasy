import { cleanName } from '@/lib/shared/accountInput';
import { requireSelf } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import crypto from 'crypto';
import { sendVerificationEmail } from '@/lib/server/email';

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
        const { user_id, name, email } = body;
        const { errorResponse: authError } = await requireSelf(user_id);
        if (authError) return authError;

        if (!user_id) {
            return NextResponse.json({ success: false, error: '缺少使用者 ID' }, { status: 400 });
        }

        // 1. Fetch current user data
        const { data: currentUser, error: fetchError } = await supabaseAdmin
            .from('managers')
            .select('name, email_address, verification_email_sent_count, last_verification_email_sent_at')
            .eq('manager_id', user_id)
            .single();

        if (fetchError) {
            console.error('Error fetching current user:', fetchError);
            return NextResponse.json({ success: false, error: '找不到這個使用者' }, { status: 404 });
        }

        const updateData = {};
        let message = '個人資料已更新';
        let emailUpdateSuccess = false;

        // --- Handle Name Update ---
        if (name !== undefined && name !== null && name !== '') {
            const cleaned = cleanName(name);
            if (!cleaned.ok) return NextResponse.json({ success: false, error: cleaned.error }, { status: 400 });
            if (cleaned.name !== currentUser.name) updateData.name = cleaned.name;
        }

        // --- Handle Email Update ---
        if (email && email !== currentUser.email_address) {
            // Check availability
            const { data: existingUsers, error: checkError } = await supabaseAdmin
                .from('managers')
                .select('manager_id')
                .eq('email_address', email);

            if (checkError) {
                return NextResponse.json({ success: false, error: '資料庫發生錯誤' }, { status: 500 });
            }

            if (existingUsers && existingUsers.length > 0) {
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
            const verification_token = crypto.randomBytes(32).toString('hex');
            const verification_token_expires = new Date();
            verification_token_expires.setHours(verification_token_expires.getHours() + 24);

            updateData.email_address = email;
            updateData.email_verified = false;
            updateData.verification_token = verification_token;
            updateData.verification_token_expires = verification_token_expires.toISOString();
            updateData.verification_email_sent_count = currentCount + 1;
            updateData.last_verification_email_sent_at = new Date().toISOString(); // Store UTC for timestamp

            message = '個人資料已更新，請到新信箱收驗證信（信件可能在垃圾郵件匣）';
            emailUpdateSuccess = true;

            // Send Verification Email
            const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpblfantasy.vercel.app';
            const verificationLink = `${baseUrl}/verify-email?token=${verification_token}`;

            try {
                await sendVerificationEmail(email, verificationLink, name || currentUser.name || 'Manager');
            } catch (emailError) {
                console.error('Failed to send verification email:', emailError);
            }
        }

        if (Object.keys(updateData).length === 0) {
            return NextResponse.json({ success: true, message: '沒有任何變更' });
        }

        const { error } = await supabaseAdmin
            .from('managers')
            .update(updateData)
            .eq('manager_id', user_id);

        if (error) {
            console.error('Error updating profile:', error);
            return NextResponse.json({ success: false, error: '更新個人資料失敗' }, { status: 500 });
        }

        return NextResponse.json({ success: true, message });
    } catch (error) {
        console.error('Unexpected error updating profile:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
