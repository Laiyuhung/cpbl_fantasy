import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { loadAddWindow } from '@/lib/server/addWindow'
import { withTiming } from '@/lib/server/handler'
import { taiwanDayStart, taiwanDayEnd } from '@/lib/shared/taiwanDate'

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

        const limitStr = settings?.max_acquisitions_per_week || 'No maximum';
        let limit = Infinity;
        const parsedLimit = parseInt(limitStr);
        if (!isNaN(parsedLimit)) {
            limit = parsedLimit;
        }

        // 2. Determine Current Week via league_schedule
        // Use Taiwan Time for consistency
        const now = new Date();
        const todayCommon = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });

        // Fetch Week 1 Start to check for Pre-season
        const { data: week1 } = await supabase
            .from('league_schedule')
            .select('week_start')
            .eq('league_id', leagueId)
            .eq('week_number', 1)
            .single();

        let usage = 0;
        let weekInfo = null;
        let isPreSeason = false;
        let isOffSeason = false;
        let dateRange = '';

        if (week1 && todayCommon < week1.week_start) {
            isPreSeason = true;
            dateRange = `Pre-season`;
        } else {
            // Find current week in schedule
            const { data: weekData } = await supabase
                .from('league_schedule')
                .select('*')
                .eq('league_id', leagueId)
                .lte('week_start', todayCommon)
                .gte('week_end', todayCommon)
                .single();

            if (weekData) {
                weekInfo = weekData;

                // 每週 Add 次數的區間：今天所在的異動週（schedule_week kind='add'），沒有才退回舊算法（#220）
                const win = await loadAddWindow(supabase, weekData, todayCommon);
                if (limit !== Infinity) {
                    limit = limit * win.multiplier;
                }

                // Format Date Range: "MM/DD - MM/DD"
                const startObj = new Date(win.start);
                const endObj = new Date(win.end);
                const startStr = `${startObj.getMonth() + 1}/${startObj.getDate()}`;
                const endStr = `${endObj.getMonth() + 1}/${endObj.getDate()}`;
                dateRange = `${startStr} - ${endStr}`;

                // 3. Count add-type transactions in this window
                const startTw = taiwanDayStart(win.start);
                const endTw = taiwanDayEnd(win.end);

                const { count, error: countError } = await supabase
                    .from('transactions')
                    .select('*', { count: 'exact', head: true })
                    .eq('league_id', leagueId)
                    .eq('manager_id', managerId)
                    .in('transaction_type', ['ADD', 'WAIVER ADD'])
                    .gte('transaction_time', startTw.toISOString())
                    .lte('transaction_time', endTw.toISOString());

                if (!countError) {
                    usage = count || 0;
                }
            } else {
                // Not Pre-season and No Week Data found -> Off-season
                isOffSeason = true;
                dateRange = 'Off-season';
            }
        }

        let displayLimit = limit === Infinity ? 'No Maximum' : limit;
        if (isPreSeason) {
            displayLimit = 'No Maximum';
        } else if (isOffSeason) {
            displayLimit = 0; // Off-season limit is 0
        }

        return NextResponse.json({
            success: true,
            usage,
            limit: displayLimit,
            remaining: displayLimit === 'No Maximum' ? 'Unlimited' : Math.max(0, displayLimit - usage),
            week: dateRange // Using 'week' field to carry the formatted label
        }, { headers: { 'Cache-Control': 'no-store' } });

    } catch (error) {
        console.error('Error fetching acquisitions:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
