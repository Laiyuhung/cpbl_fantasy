import { NextResponse } from 'next/server';
import { requireSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { friendlyError } from '@/lib/shared/apiError'

const SETTING_KEY = 'disable_create_league';

async function requireAdmin() {
  const { userId, errorResponse } = await requireSiteAdmin();
  if (errorResponse) return { ok: false, response: errorResponse };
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
