import { NextResponse } from 'next/server';
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import supabase from '@/lib/server/supabaseAdmin';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getManagerLeagues } from '@/lib/server/getManagerLeagues';
import { friendlyError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'

const CREATE_LEAGUE_SETTING_KEY = 'disable_create_league';

async function handleGet() {
  try {
    const userId = await getSessionUserId()

    const settingRes = await supabaseAdmin
      .from('system_settings')
      .select('value_bool')
      .eq('key', CREATE_LEAGUE_SETTING_KEY)
      .maybeSingle();

    if (settingRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(settingRes.error) }, { status: 500 });
    }

    const payload = {
      success: true,
      apiIntegrationBeta: true,
      createLeagueDisabled: Boolean(settingRes.data?.value_bool),
      isGuest: !userId,
      user: null,
      leagues: [],
    };

    if (!userId) {
      return NextResponse.json(payload);
    }

    const [managerRes, siteAdmin, leagues] = await Promise.all([
      supabase
        .from('managers')
        .select('name, email_verified, must_change_password')
        .eq('manager_id', userId)
        .single(),
      isSiteAdmin(userId),
      getManagerLeagues(supabase, userId, { light: true }),
    ]);

    if (managerRes.error || !managerRes.data) {
      return NextResponse.json({ success: false, error: '找不到這位使用者' }, { status: 404 });
    }

    payload.user = {
      userId,
      manager_id: userId,
      name: managerRes.data.name,
      email_verified: managerRes.data.email_verified,
      must_change_password: Boolean(managerRes.data.must_change_password),
      is_admin: siteAdmin,
      isAdmin: siteAdmin,
    };
    payload.leagues = leagues || [];

    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}

export const GET = withTiming(handleGet)
