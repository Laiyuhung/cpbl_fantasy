import { NextResponse } from 'next/server';
import { newToken, hashToken, isTokenFormat } from '@/lib/server/emailToken'
import supabase from '@/lib/server/supabaseAdmin';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');

    if (!token || !isTokenFormat(token)) {
      return NextResponse.json(
        { success: false, error: '驗證連結無效', code: 'TOKEN_INVALID' },
        { status: 400 }
      );
    }

    // Find user with this token
    const { data: users, error: findError } = await supabase
      .from('managers')
      .select('manager_id, email_verified, verification_token_expires, name')
      .eq('verification_token', hashToken(token));

    if (findError) {
      console.error('Error finding user:', findError);
      return NextResponse.json(
        { success: false, error: '信箱驗證失敗，請稍後再試' },
        { status: 500 }
      );
    }

    if (!users || users.length === 0) {
      return NextResponse.json(
        { success: false, error: '驗證連結無效或已經使用過', code: 'TOKEN_INVALID' },
        { status: 404 }
      );
    }

    const user = users[0];

    // Check if already verified
    if (user.email_verified) {
      return NextResponse.json(
        {
          success: true,
          message: '這個信箱已經完成驗證',
          alreadyVerified: true
        },
        { status: 200 }
      );
    }

    // Check if token expired
    const now = new Date();
    const expiresAt = new Date(user.verification_token_expires);

    if (now > expiresAt) {
      return NextResponse.json(
        { success: false, error: '驗證連結已過期，請重新寄送驗證信', code: 'TOKEN_EXPIRED' },
        { status: 410 }
      );
    }

    // Update user as verified
    const { error: updateError } = await supabase
      .from('managers')
      .update({
        email_verified: true,
        verification_token: null,
        verification_token_expires: null
      })
      .eq('manager_id', user.manager_id);

    if (updateError) {
      console.error('Error updating user:', updateError);
      return NextResponse.json(
        { success: false, error: '信箱驗證失敗，請稍後再試' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: '信箱驗證成功！現在可以登入了。',
        userName: user.name
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('Email verification error:', err);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤，請稍後再試' },
      { status: 500 }
    );
  }
}
