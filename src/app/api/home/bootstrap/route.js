import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/auth'
import { createClient } from '@supabase/supabase-js';
import supabaseAdmin from '@/lib/supabaseAdmin';
import { getManagerLeagues } from '@/lib/getManagerLeagues';
import { friendlyError } from '@/lib/apiError'
import { viewerSeesTestData, withoutSimSchedule } from '@/lib/testData'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const CREATE_LEAGUE_SETTING_KEY = 'disable_create_league';

function getTaiwanDateString() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  return formatter.format(new Date());
}

export async function GET() {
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
        .select('id, title, content, created_at, updated_at')
        .eq('is_active', true)
        .order('created_at', { ascending: false }),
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

    const [managerRes, adminRes, leagues] = await Promise.all([
      supabase
        .from('managers')
        .select('name, email_verified')
        .eq('manager_id', userId)
        .single(),
      supabase
        .from('admin')
        .select('manager_id')
        .eq('manager_id', userId)
        .maybeSingle(),
      getManagerLeagues(supabase, userId),
    ]);

    if (managerRes.error || !managerRes.data) {
      return NextResponse.json({ success: false, error: '找不到這位使用者' }, { status: 404 });
    }

    if (adminRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(adminRes.error) }, { status: 500 });
    }

    payload.user = {
      userId,
      name: managerRes.data.name,
      email_verified: managerRes.data.email_verified,
      is_admin: Boolean(adminRes.data),
      isAdmin: Boolean(adminRes.data),
    };
    payload.leagues = leagues || [];

    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}
