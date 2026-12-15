import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { getAcquisitionUsage } from '@/lib/server/acquisitions'
import { withTiming } from '@/lib/server/handler'
import { taiwanToday } from '@/lib/shared/taiwanDate'

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const managerId = searchParams.get('manager_id');

    if (!managerId) {
        return NextResponse.json({ success: false, error: '缺少玩家編號' }, { status: 400 });
    }

    try {
        // 1. Fetch League Settings
        const { data: settings } = await supabase
            .from('league_settings')
            .select('max_acquisitions_per_week')
            .eq('league_id', leagueId)
            .single();

        const acq = await getAcquisitionUsage(supabase, {
            leagueId, managerIds: [managerId], date: taiwanToday(),
            maxAcquisitionsPerWeek: settings?.max_acquisitions_per_week,
        });
        const usage = acq.usage[String(managerId)] || 0;

        const displayLimit = acq.limit === Infinity ? 'No Maximum' : acq.limit;

        return NextResponse.json({
            success: true,
            usage,
            limit: displayLimit,
            remaining: displayLimit === 'No Maximum' ? 'Unlimited' : Math.max(0, displayLimit - usage),
            week: acq.range // Using 'week' field to carry the formatted label
        }, { headers: { 'Cache-Control': 'no-store' } });

    } catch (error) {
        console.error('Error fetching acquisitions:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
