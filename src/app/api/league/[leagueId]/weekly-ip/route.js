import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { loadBoxscoreRows } from '@/lib/server/boxscoreRows';
import { friendlyError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'
import { taiwanDayStart, taiwanDayEnd } from '@/lib/shared/taiwanDate'

// source = 'boxscore'：本週 IP 改用爬官網的逐局資料（cpbl_game_boxscores）算：
// 本週每一天、該經理人「先發位置（非 BN／IL／NA／SUSP）上的投手」在官網資料的局數加總（規則和 v_weekly_league_pitching_stats 一致）
async function weeklyIpFromBoxscores(leagueId, managerId, weekStart, weekEnd) {
    const { data: roster, error } = await supabase
        .from('league_roster_positions')
        .select('player_id, game_date, position')
        .eq('league_id', leagueId)
        .eq('manager_id', managerId)
        .gte('game_date', weekStart)
        .lte('game_date', weekEnd)
        .not('position', 'in', '(BN,IL,NA,SUSP)');
    if (error) throw new Error(error.message);
    const activeByDate = new Map();
    for (const r of roster || []) {
        const d = String(r.game_date).slice(0, 10);
        if (!activeByDate.has(d)) activeByDate.set(d, new Set());
        activeByDate.get(d).add(String(r.player_id));
    }
    const dates = [...activeByDate.keys()];
    const perDay = await Promise.all(dates.map((d) => loadBoxscoreRows(d).then((r) => ({ d, rows: r.pitching }))));
    let outs = 0;
    for (const { d, rows } of perDay) {
        for (const row of rows) {
            if (!activeByDate.get(d).has(String(row.player_id))) continue;
            const ip = Number(row.innings_pitched) || 0;
            outs += Math.floor(ip) * 3 + Math.round((ip - Math.floor(ip)) * 10);
        }
    }
    return Math.floor(outs / 3) + (outs % 3) / 10;
}

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const managerId = searchParams.get('manager_id');
    const dateParam = searchParams.get('date');
    const source = searchParams.get('source');

    if (!managerId) {
        return NextResponse.json({ success: false, error: '缺少玩家編號' }, { status: 400 });
    }

    try {
        // Use provided date, or fall back to today (Taiwan time)
        const todayTw = dateParam || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });

        const { data: weekData } = await supabase
            .from('league_schedule')
            .select('week_number, week_start, week_end')
            .eq('league_id', leagueId)
            .lte('week_start', todayTw)
            .gte('week_end', todayTw)
            .single();

        if (!weekData) {
            return NextResponse.json({ success: true, ip: 0, weekNumber: null, addCount: 0 });
        }

        // Fetch weekly IP from v_weekly_manager_stats（官網數據模式：改由 cpbl_game_boxscores 算）
        const boxscoreIp = source === 'boxscore'
            ? await weeklyIpFromBoxscores(leagueId, managerId, weekData.week_start, weekData.week_end)
            : null;
        const { data: statsData } = await supabase
            .from('v_weekly_manager_stats')
            .select('p_ip')
            .eq('league_id', leagueId)
            .eq('manager_id', managerId)
            .eq('week_number', weekData.week_number)
            .single();

        // Count acquisitions this week (ADD + WAIVER ADD)
        const startTw = taiwanDayStart(weekData.week_start);
        const endTw = taiwanDayEnd(weekData.week_end);

        const { count: addCount } = await supabase
            .from('transactions')
            .select('*', { count: 'exact', head: true })
            .eq('league_id', leagueId)
            .eq('manager_id', managerId)
            .in('transaction_type', ['ADD', 'WAIVER ADD'])
            .gte('transaction_time', startTw.toISOString())
            .lte('transaction_time', endTw.toISOString());

        return NextResponse.json({
            success: true,
            ip: boxscoreIp ?? statsData?.p_ip ?? 0,
            weekNumber: weekData.week_number,
            weekStart: weekData.week_start,
            weekEnd: weekData.week_end,
            addCount: addCount || 0
        });

    } catch (error) {
        console.error('Weekly IP API Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
