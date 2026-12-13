import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';

export async function GET(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const week = searchParams.get('week');

    if (!leagueId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
    }

    if (!week) {
        return NextResponse.json({ success: false, error: '請提供週次' }, { status: 400 });
    }

    try {
        const { data: matchups, error } = await supabase
            .from('league_matchups')
            .select('*')
            .eq('league_id', leagueId)
            .eq('week_number', week);

        if (error) {
            console.error('Error fetching matchups:', error);
            return NextResponse.json({ success: false, error: '讀取對戰失敗' }, { status: 500 });
        }

        return NextResponse.json({ success: true, matchups });
    } catch (error) {
        console.error('Unexpected error:', error);
        return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
    }
}
