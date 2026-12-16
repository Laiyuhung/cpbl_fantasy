import { NextResponse } from 'next/server';
import { newToken, hashToken } from '@/lib/server/emailToken'
import supabase from '@/lib/server/supabaseAdmin';
import { hashPassword } from '@/lib/server/passwordHash';
import { sendVerificationEmail, sendAccountExistsEmail } from '@/lib/server/email';
import { checkDailyEmailQuota } from '@/lib/server/emailRateLimit';
import { clientIp, registerRateLimited, REGISTER_LIMITED_MESSAGE } from '@/lib/server/loginRateLimit';
import { normalizeEmail, isValidEmail, cleanName } from '@/lib/shared/accountInput';

const REGISTRATION_DISABLED = false;
const REGISTER_OK_MESSAGE = '註冊成功！請到信箱收取驗證信。';

export async function POST(request) {
  try {
    if (REGISTRATION_DISABLED) {
      return NextResponse.json(
        { success: false, error: '目前暫停開放註冊' },
        { status: 403 }
      );
    }

    // 先擋頻率（每個 IP 每小時 20 次），避免有人用腳本大量註冊把寄信額度用光
    if (await registerRateLimited(clientIp(request))) {
      return NextResponse.json({ success: false, error: REGISTER_LIMITED_MESSAGE }, { status: 429 });
    }

    const body = await request.json();
    const { name: rawName, email, password } = body;
    const email_address = normalizeEmail(email); // 信箱一律小寫，大小寫不同不能註冊兩個帳號
    const nameCheck = cleanName(rawName);
    const name = nameCheck.name;

    // Validate required fields
    if (!rawName || !email_address || !password) {
      return NextResponse.json(
        { success: false, error: '暱稱、電子信箱與密碼為必填' },
        { status: 400 }
      );
    }

    if (!nameCheck.ok) {
      return NextResponse.json({ success: false, error: nameCheck.error }, { status: 400 });
    }
    if (!isValidEmail(email_address)) {
      return NextResponse.json({ success: false, error: '電子信箱格式不正確' }, { status: 400 });
    }
    if (typeof password !== 'string') {
      return NextResponse.json({ success: false, error: '密碼格式不正確' }, { status: 400 });
    }

    // Validate password length
    if (password.length < 6) {
      return NextResponse.json(
        { success: false, error: '密碼長度至少需要 6 個字元' },
        { status: 400 }
      );
    }

    // Check if email already exists
    const { data: existingUsers, error: checkError } = await supabase
      .from('managers')
      .select('manager_id, name, email_address, verification_email_sent_count, last_verification_email_sent_at')
      .ilike('email_address', email_address.replace(/[\\%_]/g, (c) => '\\' + c)); // 舊帳號可能有大寫，不分大小寫比對

    if (checkError) {
      console.error('Error checking existing user:', checkError);
      return NextResponse.json(
        { success: false, error: '檢查帳號時發生錯誤，請稍後再試' },
        { status: 500 }
      );
    }

    // 信箱已經註冊過：回應與「註冊成功」完全相同（不透露哪些信箱有帳號，#176），
    // 另外寄一封「你已經有帳號」給帳號本人。為了讓兩條路徑耗時相近，同樣做一次密碼雜湊。
    if (existingUsers && existingUsers.length > 0) {
      await hashPassword(password);
      const existing = existingUsers[0];
      const quota = checkDailyEmailQuota(existing); // 與驗證信、重設信合併計算每日上限
      if (quota.allowed) {
        const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpbl-fantasy.cpblfantasy.workers.dev';
        try {
          await supabase
            .from('managers')
            .update({ verification_email_sent_count: quota.nextCount, last_verification_email_sent_at: new Date().toISOString() })
            .eq('manager_id', existing.manager_id);
          await sendAccountExistsEmail(existing.email_address, existing.name, `${baseUrl}/login`, `${baseUrl}/forgot-password`);
        } catch (emailError) {
          console.error('Failed to send account-exists email:', emailError);
        }
      }
      return NextResponse.json({ success: true, message: REGISTER_OK_MESSAGE }, { status: 201 });
    }

    // Generate verification token
    const verification_token = newToken();
    const verification_token_expires = new Date();
    verification_token_expires.setHours(verification_token_expires.getHours() + 24); // 24 hours expiry

    // Hash password（bcrypt cost 10，在資料庫算，#353）
    const hashedPassword = await hashPassword(password);

    // Insert new manager
    const { error } = await supabase
      .from('managers')
      .insert([
        {
          name,
          email_address,
          password: hashedPassword,
          must_change_password: false,
          email_verified: false,
          verification_token: hashToken(verification_token),
          verification_token_expires: verification_token_expires.toISOString()
        }
      ])
      .select();

    if (error) {
      // 23505：同一個信箱的另一個請求搶先建立了（資料庫的唯一索引 managers_email_lower_uniq 擋下）。
      // 回應要和「信箱已註冊」「註冊成功」完全相同，不能因為競態而洩漏這個信箱有帳號（#176、#211）。
      if (error.code === '23505') {
        return NextResponse.json({ success: true, message: REGISTER_OK_MESSAGE }, { status: 201 });
      }
      console.error('Error creating user:', error);
      return NextResponse.json(
        { success: false, error: '建立帳號失敗，請稍後再試' },
        { status: 500 }
      );
    }

    // Send verification email
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpbl-fantasy.cpblfantasy.workers.dev';
    const verificationLink = `${baseUrl}/verify-email?token=${verification_token}`;
    
    try {
      await sendVerificationEmail(email_address, verificationLink, name);
    } catch (emailError) {
      console.error('Failed to send verification email:', emailError);
      // Don't fail registration if email fails, but log it
    }

    return NextResponse.json(
      {
        success: true,
        message: REGISTER_OK_MESSAGE,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('Registration error:', err);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤，請稍後再試' },
      { status: 500 }
    );
  }
}
