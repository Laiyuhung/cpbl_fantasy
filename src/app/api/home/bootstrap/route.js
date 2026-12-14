import { NextResponse } from 'next/server';
import { getTaiwanDateString } from '@/lib/shared/taiwanDate';
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getManagerLeagues } from '@/lib/server/getManagerLeagues';
import { friendlyError } from '@/lib/shared/apiError'
import { viewerSeesTestData, withoutSimSchedule } from '@/lib/server/testData'
import { withTiming } from '@/lib/server/handler'

const CREATE_LEAGUE_SETTING_KEY = 'disable_create_league';

async function handleGet() {
  try {
    const userId = await getSessionUserId()

    const taiwanToday = getTaiwanDateString();

    const seesTest = await viewerSeesTestData(); // 首頁沒有聯盟脈絡：只有網站管理員看得到模擬賽季的假賽程
    const [settingRes, announcementsRes, scheduleRes] = await Promise.all([
      supabaseAdmin
        .from('system_settings')
        .select('value_bool')
        .eq('key', CREATE_LEAGUE_SETTING_KEY)
        .maybeSingle(),
      supabaseAdmin
        .from('announcements')
        // 首頁橫幅只顯示最新一則的標題：只取一筆、不含全文（完整公告在 /announcements 頁另外讀）（#239）
        .select('id, title, created_at')
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(1),
      (() => {
        const q = supabaseAdmin
          .from('cpbl_schedule')
          .select('*')
          .eq('major_game', true)
          .eq('date', taiwanToday)
          .order('game_no', { ascending: true });
        return seesTest ? q : withoutSimSchedule(q);
      })(),
    ]);

    if (settingRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(settingRes.error) }, { status: 500 });
    }

    if (announcementsRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(announcementsRes.error) }, { status: 500 });
    }

    if (scheduleRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(scheduleRes.error) }, { status: 500 });
    }

    const payload = {
      success: true,
      apiIntegrationBeta: true,
      isGuest: !userId,
      createLeagueDisabled: Boolean(settingRes.data?.value_bool),
      announcements: announcementsRes.data || [],
      scheduleDate: taiwanToday,
      scheduleGames: scheduleRes.data || [],
      user: null,
      leagues: [],
    };

    if (!userId) {
      return NextResponse.json(payload);
    }

    const [managerRes, siteAdmin, leagues] = await Promise.all([
      supabaseAdmin
        .from('managers')
        .select('name, email_verified')
        .eq('manager_id', userId)
        .single(),
      isSiteAdmin(userId),
      getManagerLeagues(supabaseAdmin, userId),
    ]);

    if (managerRes.error || !managerRes.data) {
      return NextResponse.json({ success: false, error: '找不到這位使用者' }, { status: 404 });
    }

    payload.user = {
      userId,
      name: managerRes.data.name,
      email_verified: managerRes.data.email_verified,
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
