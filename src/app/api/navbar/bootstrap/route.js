import { NextResponse } from 'next/server';
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getManagerLeagues } from '@/lib/server/getManagerLeagues';
import { friendlyError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'
import { getFlag } from '@/lib/server/systemFlags'

async function handleGet() {
  try {
    const userId = await getSessionUserId()

    // 「建立聯盟按鈕要不要灰掉」讀不到時用預設值（不停用），不讓導覽列整個載不出來
    const createLeagueDisabled = await getFlag('disableCreateLeague');

    const payload = {
      success: true,
      apiIntegrationBeta: true,
      createLeagueDisabled,
      isGuest: !userId,
      user: null,
      leagues: [],
    };

    if (!userId) {
      return NextResponse.json(payload);
    }

    const [managerRes, siteAdmin, leagues] = await Promise.all([
      supabaseAdmin
        .from('managers')
        .select('name, email_verified, must_change_password')
        .eq('manager_id', userId)
        .single(),
      isSiteAdmin(userId),
      getManagerLeagues(supabaseAdmin, userId, { light: true }),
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
