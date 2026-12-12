import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';
import { getSessionUserId } from '@/lib/server/auth'

export async function GET(request, { params }) {
    const { leagueId } = await params;
    const userId = await getSessionUserId()

    if (!userId) {
        return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 });
    }

    if (!leagueId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
    }

    try {
        // Check if user is commissioner or co-commissioner
        const { data: member, error: memberError } = await supabase
            .from('league_members')
            .select('role')
            .eq('league_id', leagueId)
            .eq('manager_id', userId)
            .single();

        if (memberError || !member) {
            return NextResponse.json({ success: false, error: '你不是這個聯盟的成員' }, { status: 403 });
        }

        if (member.role !== 'Commissioner' && member.role !== 'Co-Commissioner') {
            return NextResponse.json({ success: false, error: '只有管理員可以查看最終排名' }, { status: 403 });
        }

        // Fetch final standings
        const { data: standings, error: standingsError } = await supabase
            .from('league_final_standings')
            .select('*')
            .eq('league_id', leagueId)
            .order('rank', { ascending: true });

        if (standingsError) {
            console.error('Error fetching final standings:', standingsError);
            return NextResponse.json({ success: false, error: '讀取最終排名失敗' }, { status: 500 });
        }

        return NextResponse.json({ 
            success: true, 
            standings: standings || []
        });
    } catch (error) {
        console.error('Unexpected error:', error);
        return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
    }
}

export async function POST(request, { params }) {
    const { leagueId } = await params;
    const userId = await getSessionUserId()

    if (!userId) {
        return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 });
    }

    if (!leagueId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
    }

    try {
        // Check if user is commissioner or co-commissioner
        const { data: member, error: memberError } = await supabase
            .from('league_members')
            .select('role')
            .eq('league_id', leagueId)
            .eq('manager_id', userId)
            .single();

        if (memberError || !member) {
            return NextResponse.json({ success: false, error: '你不是這個聯盟的成員' }, { status: 403 });
        }

        if (member.role !== 'Commissioner' && member.role !== 'Co-Commissioner') {
            return NextResponse.json({ success: false, error: '只有管理員可以設定最終排名' }, { status: 403 });
        }

        const body = await request.json();
        const { standings } = body;

        if (!Array.isArray(standings) || standings.length === 0) {
            return NextResponse.json({ success: false, error: '請提供排名陣列' }, { status: 400 });
        }

        // Validate each standing entry
        for (const standing of standings) {
            if (!standing.manager_id || typeof standing.rank !== 'number') {
                return NextResponse.json({ success: false, error: '每筆排名都必須有 manager_id 與名次' }, { status: 400 });
            }
        }

        // Delete existing final standings for this league
        const { error: deleteError } = await supabase
            .from('league_final_standings')
            .delete()
            .eq('league_id', leagueId);

        if (deleteError) {
            console.error('Error deleting existing final standings:', deleteError);
            return NextResponse.json({ success: false, error: '清除舊的最終排名失敗' }, { status: 500 });
        }

        // Insert new final standings
        const { data: insertData, error: insertError } = await supabase
            .from('league_final_standings')
            .insert(
                standings.map(standing => ({
                    league_id: leagueId,
                    manager_id: standing.manager_id,
                    rank: standing.rank
                }))
            )
            .select();

        if (insertError) {
            console.error('Error inserting final standings:', insertError);
            return NextResponse.json({ success: false, error: '寫入最終排名失敗' }, { status: 500 });
        }

        return NextResponse.json({ 
            success: true, 
            finalStandings: insertData,
            message: '最終排名已更新'
        });
    } catch (error) {
        console.error('Unexpected error:', error);
        return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
    }
}