import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { withTiming } from '@/lib/server/handler'
import { getClinchedManagerIds } from '@/lib/server/clinchedPlayoffs'

async function handleGet(request, { params }) {
    try {
        const { leagueId } = await params;
        const { errorResponse: authError } = await requireLeagueMember(leagueId);
        if (authError) return authError;

        if (!leagueId) {
            return NextResponse.json(
                { success: false, error: '缺少聯盟編號' },
                { status: 400 }
            );
        }

        // Fetch standings from the v_league_standings view
        const { data: standings, error: standingsError } = await supabase
            .from('v_league_standings')
            .select('*')
            .eq('league_id', leagueId)
            .order('rank', { ascending: true });

        if (standingsError) {
            console.error('Error fetching standings:', standingsError);
            return NextResponse.json(
                { success: false, error: '讀取排名失敗' },
                { status: 500 }
            );
        }

        // Fetch waiver priority
        const { data: waiverPriorities, error: waiverError } = await supabase
            .from('waiver_priority')
            .select('manager_id, rank')
            .eq('league_id', leagueId);

        if (waiverError) {
            console.error('Error fetching waiver priority:', waiverError);
            // Don't fail the whole request, just log it
        }

        // Merge waiver rank into standings
        const clinchedIds = await getClinchedManagerIds(supabase, leagueId, { standings });
        const standingsWithWaiver = standings.map(team => {
            const waiver = waiverPriorities?.find(w => w.manager_id === team.manager_id);
            return {
                ...team,
                waiver_rank: waiver ? waiver.rank : '-',
                clinched_playoffs: clinchedIds.has(team.manager_id)
            };
        });

        return NextResponse.json({
            success: true,
            standings: standingsWithWaiver || [],
        });
    } catch (error) {
        console.error('Unexpected error in standings API:', error);
        return NextResponse.json(
            { success: false, error: '發生未預期的錯誤' },
            { status: 500 }
        );
    }
}

export const GET = withTiming(handleGet)
