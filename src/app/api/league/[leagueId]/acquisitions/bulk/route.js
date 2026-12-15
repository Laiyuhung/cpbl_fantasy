import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { getAcquisitionUsage } from '@/lib/server/acquisitions'
import { taiwanToday } from '@/lib/shared/taiwanDate'

export async function POST(request, { params }) {
  const { leagueId } = await params;
  const { errorResponse: authError } = await requireLeagueMember(leagueId);
  if (authError) return authError;

  try {
    let managerIds = [];

    try {
      const body = await request.json();
      if (Array.isArray(body?.manager_ids)) {
        managerIds = [...new Set(body.manager_ids.map((id) => String(id).trim()).filter(Boolean))];
      }
    } catch {
      managerIds = [];
    }

    // 只回傳這個聯盟成員的資料：body 傳來的 manager_ids 一律和成員名單取交集（不能用來查別人的加人次數）
    const { data: memberRows, error: membersError } = await supabase
      .from('league_members')
      .select('manager_id')
      .eq('league_id', leagueId);

    if (membersError) {
      throw membersError;
    }

    const memberIdSet = new Set((memberRows || []).map((m) => String(m.manager_id).trim()).filter(Boolean));
    managerIds = managerIds.length === 0 ? [...memberIdSet] : managerIds.filter((id) => memberIdSet.has(id));

    if (managerIds.length === 0) {
      return NextResponse.json({ success: true, acquisitionsByManager: {} });
    }

    const { data: settings, error: settingsError } = await supabase
      .from('league_settings')
      .select('max_acquisitions_per_week')
      .eq('league_id', leagueId)
      .single();

    if (settingsError) {
      throw settingsError;
    }

    const acq = await getAcquisitionUsage(supabase, {
      leagueId, managerIds, date: taiwanToday(),
      maxAcquisitionsPerWeek: settings?.max_acquisitions_per_week, strict: true,
    });

    const acquisitionsByManager = {};
    managerIds.forEach((managerId) => {
      const usage = acq.usage[managerId] || 0;
      acquisitionsByManager[managerId] = {
        usage,
        limit: acq.limit === Infinity ? 'No Maximum' : acq.limit,
        remaining: acq.limit === Infinity ? 'Unlimited' : Math.max(0, acq.limit - usage),
        week: acq.range,
      };
    });

    return NextResponse.json({ success: true, acquisitionsByManager });
  } catch (error) {
    console.error('Error fetching bulk acquisitions:', error);
    return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}
