import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { sendVerificationEmail } from '@/lib/server/email';

const REGISTRATION_DISABLED = false;

export async function POST(request) {
  try {
    if (REGISTRATION_DISABLED) {
      return NextResponse.json(
        { success: false, error: '目前暫停開放註冊' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { name, email, password } = body;
    const email_address = email; // Map email to email_address

    // Validate required fields
    if (!name || !email_address || !password) {
      return NextResponse.json(
        { success: false, error: '暱稱、電子信箱與密碼為必填' },
        { status: 400 }
      );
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
      .select('manager_id')
      .eq('email_address', email_address);

    if (checkError) {
      console.error('Error checking existing user:', checkError);
      return NextResponse.json(
        { success: false, error: '檢查帳號時發生錯誤，請稍後再試' },
        { status: 500 }
      );
    }

    if (existingUsers && existingUsers.length > 0) {
      return NextResponse.json(
        { success: false, error: '這個電子信箱已經註冊過了' },
        { status: 409 }
      );
    }

    // Generate verification token
    const verification_token = crypto.randomBytes(32).toString('hex');
    const verification_token_expires = new Date();
    verification_token_expires.setHours(verification_token_expires.getHours() + 24); // 24 hours expiry

    // Hash password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Insert new manager
    const { data, error } = await supabase
      .from('managers')
      .insert([
        {
          name,
          email_address,
          password: hashedPassword,
          must_change_password: false,
          email_verified: false,
          verification_token,
          verification_token_expires: verification_token_expires.toISOString()
        }
      ])
      .select();

    if (error) {
      console.error('Error creating user:', error);
      return NextResponse.json(
        { success: false, error: '建立帳號失敗，請稍後再試' },
        { status: 500 }
      );
    }

    // Send verification email
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cpblfantasy.vercel.app';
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
        message: '註冊成功！請到信箱收取驗證信。',
        user: {
          manager_id: data[0].manager_id,
          name: data[0].name,
          email_address: data[0].email_address,
          email_verified: false
        }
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
