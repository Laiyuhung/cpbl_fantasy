import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/auth'
import supabaseAdmin from '@/lib/supabaseAdmin';
import { friendlyError } from '@/lib/apiError'

const SETTING_KEY = 'disable_create_league';

async function requireAdmin() {
  const userId = await getSessionUserId()

  if (!userId) {
    return { ok: false, response: NextResponse.json({ success: false, error: '沒有權限或尚未登入' }, { status: 401 }) };
  }

  const { data, error } = await supabaseAdmin
    .from('admin')
    .select('manager_id')
    .eq('manager_id', userId)
    .single();

  if (error || !data) {
    return { ok: false, response: NextResponse.json({ success: false, error: '沒有權限' }, { status: 403 }) };
  }

  return { ok: true, userId };
}

export async function GET() {
  try {
    const { data, error } = await supabaseAdmin
      .from('system_settings')
      .select('value_bool, updated_at')
      .eq('key', SETTING_KEY)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      disabled: Boolean(data?.value_bool),
      updatedAt: data?.updated_at || null,
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const disabled = body?.disabled;

    if (typeof disabled !== 'boolean') {
      return NextResponse.json({ success: false, error: 'disabled 必須是 true 或 false' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('system_settings')
      .upsert({ key: SETTING_KEY, value_bool: disabled }, { onConflict: 'key' })
      .select('value_bool, updated_at')
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      disabled: Boolean(data?.value_bool),
      updatedAt: data?.updated_at || null,
      message: disabled ? '已關閉建立聯盟' : '已開放建立聯盟',
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}
