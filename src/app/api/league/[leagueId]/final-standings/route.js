import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';

export async function GET(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;

    if (!leagueId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
    }

    try {
        const { data: finalStandings, error } = await supabase
            .from('league_final_standings')
            .select('*')
            .eq('league_id', leagueId)
            .order('rank', { ascending: true });

        if (error) {
            console.error('Error fetching final standings:', error);
            return NextResponse.json({ success: false, error: '讀取最終排名失敗' }, { status: 500 });
        }

        return NextResponse.json({ success: true, finalStandings });
    } catch (error) {
        console.error('Unexpected error:', error);
        return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
    }
}