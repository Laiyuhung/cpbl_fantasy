import { requireSelf } from '@/lib/auth';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/supabaseAdmin';
import bcrypt from 'bcryptjs';
import { passwordVersion, rememberSessionVersion } from '@/lib/session';

export async function PUT(request) {
    try {
        const body = await request.json();
        const { user_id, currentPassword, newPassword } = body;
        const { errorResponse: authError } = await requireSelf(user_id);
        if (authError) return authError;

        if (!user_id || !currentPassword || !newPassword) {
            return NextResponse.json({ error: '請填寫所有欄位' }, { status: 400 });
        }

        if (typeof newPassword !== 'string' || newPassword.length < 6) {
            return NextResponse.json({ error: '新密碼至少需要 6 個字元' }, { status: 400 });
        }

        // 1. Fetch current password hash
        const { data: user, error: fetchError } = await supabaseAdmin
            .from('managers')
            .select('password')
            .eq('manager_id', user_id)
            .single();

        if (fetchError || !user) {
            return NextResponse.json({ error: '找不到這個使用者' }, { status: 404 });
        }

        // 2. Verify current password
        const isValid = await bcrypt.compare(currentPassword, user.password);
        if (!isValid) {
            return NextResponse.json({ error: '目前的密碼不正確' }, { status: 401 });
        }

        // 3. Hash new password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        // 4. Update password and force re-login (optional: set must_change_password to false if it was true)
        const { error: updateError } = await supabaseAdmin
            .from('managers')
            .update({
                password: hashedPassword,
                // verification_token: null // Optional: Invalidate any tokens if you have session management logic
            })
            .eq('manager_id', user_id);

        if (updateError) {
            console.error('Error updating password:', updateError);
            return NextResponse.json({ error: '更新密碼失敗', details: updateError.message, code: updateError.code }, { status: 500 });
        }

        // 密碼版本變了：所有裝置上舊的登入都會失效（這個裝置的畫面會接著登出）
        rememberSessionVersion(user_id, await passwordVersion(hashedPassword));
        return NextResponse.json({ success: true, message: '密碼已更新，請重新登入' });

    } catch (error) {
        console.error('Unexpected error changing password:', error);
        return NextResponse.json({ error: '伺服器發生錯誤' }, { status: 500 });
    }
}
