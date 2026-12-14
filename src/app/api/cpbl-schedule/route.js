import { isIsoDate, dateRangeError } from '@/lib/shared/queryInput';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { friendlyError } from '@/lib/shared/apiError'
import { viewerSeesTestData, withoutSimSchedule } from '@/lib/server/testData'

export async function GET(request) {
    const bootstrapAccess = request.headers.get('x-bootstrap-request');
    if (bootstrapAccess !== '1') {
        return NextResponse.json({ success: false, error: '沒有權限' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');
    const start = searchParams.get('start');
    const end = searchParams.get('end');

    if ((date && !isIsoDate(date)) || ((start || end) && (!start || !end || dateRangeError(start, end)))) {
        return NextResponse.json({ success: false, error: dateRangeError(start, end) || '日期格式必須是 YYYY-MM-DD' }, { status: 400 });
    }

    try {
        let query = supabaseAdmin
            .from('cpbl_schedule')
            .select('*')
            .eq('major_game', true)
            .order('game_no', { ascending: true }); // Default sort by game number

        if (date) {
            query = query.eq('date', date);
        } else if (start && end) {
            query = query.gte('date', start).lte('date', end);
        } else {
            // Default: Returns nothing or maybe today's games?
            // Let's return today's games if no params provided, or maybe just empty to save bandwidth.
            // Actually, returning "upcoming" games might be nice?
            // Let's stick to explicit date requests for the widget to keep it simple.
            // If no date, return today.
            const today = new Date().toISOString().split('T')[0];
            query = query.eq('date', today);
        }

        // 模擬賽季的假賽程只有測試聯盟（帶 league_id）與網站管理員看得到
        if (!(await viewerSeesTestData(searchParams.get('league_id')))) query = withoutSimSchedule(query);
        const { data, error } = await query;

        if (error) {
            console.error('[CPBL Schedule API Public] Fetch Error:', error);
            return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
        }

        return NextResponse.json({ success: true, data });
    } catch (error) {
        console.error('[CPBL Schedule API Public] Server Error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
