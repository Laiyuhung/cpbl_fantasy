import { createClient } from '@supabase/supabase-js';
import { getTestLeagueIds } from '@/lib/testData';
import { NextResponse } from 'next/server';

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function GET() {
    try {
        // Step 1: Get all leagues that are publicly viewable
        const { data: publicLeagues, error: leaguesError } = await supabase
            .from('league_settings')
            .select('league_id, league_name, max_teams, scoring_type, draft_type, playoffs, created_at, live_draft_time')
            .eq('make_league_publicly_viewable', 'Yes');

        if (leaguesError) {
            console.error('Error fetching public leagues:', leaguesError);
            return NextResponse.json({ success: false, error: '讀取聯盟列表失敗' }, { status: 500 });
        }

        // 測試聯盟不出現在公開聯盟列表
        const testIds = await getTestLeagueIds();
        const visibleLeagues = (publicLeagues || []).filter(l => !testIds.has(l.league_id));
        if (visibleLeagues.length === 0) {
            return NextResponse.json({ success: true, leagues: [] });
        }

        const leagueIds = visibleLeagues.map(l => l.league_id);

        // Step 2: Get league statuses - only pre-draft
        const { data: statuses, error: statusError } = await supabase
            .from('league_statuses')
            .select('league_id, status')
            .in('league_id', leagueIds)
            .eq('status', 'pre-draft');

        if (statusError) {
            console.error('Error fetching statuses:', statusError);
            return NextResponse.json({ success: false, error: '讀取狀態失敗' }, { status: 500 });
        }

        const preDraftLeagueIds = new Set((statuses || []).map(s => s.league_id));

        // Step 3: Get finalized leagues (to exclude)
        const { data: finalizedLeagues, error: finalizedError } = await supabase
            .from('league_finalized_status')
            .select('league_id')
            .in('league_id', leagueIds);

        if (finalizedError) {
            console.error('Error fetching finalized:', finalizedError);
            // Continue even if error - just don't exclude any
        }

        const finalizedLeagueIds = new Set((finalizedLeagues || []).map(f => f.league_id));

        // Step 4: Get member counts for each league
        const { data: memberCounts, error: memberError } = await supabase
            .from('league_members')
            .select('league_id')
            .in('league_id', leagueIds);

        if (memberError) {
            console.error('Error fetching members:', memberError);
            return NextResponse.json({ success: false, error: '讀取成員失敗' }, { status: 500 });
        }

        // Count members per league
        const memberCountMap = {};
        (memberCounts || []).forEach(m => {
            memberCountMap[m.league_id] = (memberCountMap[m.league_id] || 0) + 1;
        });

        // 邀請中的人先占席位（有人被邀請但還沒回覆時，這些席位不開放給公開加入）
        const reservedMap = {};
        const { data: inviteRows, error: inviteError } = await supabase
            .from('league_invites')
            .select('league_id, manager_id')
            .eq('status', 'pending')
            .in('league_id', leagueIds);
        if (!inviteError) {
            const { data: allMembers } = await supabase.from('league_members').select('league_id, manager_id').in('league_id', leagueIds);
            const inLeague = new Set((allMembers || []).map(m => `${m.league_id}:${m.manager_id}`));
            (inviteRows || []).forEach(r => {
                if (!inLeague.has(`${r.league_id}:${r.manager_id}`)) reservedMap[r.league_id] = (reservedMap[r.league_id] || 0) + 1;
            });
        }

        // Step 5: Filter and build final list
        const now = new Date();
        const eligibleLeagues = visibleLeagues.filter(league => {
            // Must be pre-draft
            if (!preDraftLeagueIds.has(league.league_id)) return false;

            // Must NOT be finalized
            if (finalizedLeagueIds.has(league.league_id)) return false;

            // Must NOT be full
            const currentMembers = memberCountMap[league.league_id] || 0;
            if (currentMembers + (reservedMap[league.league_id] || 0) >= league.max_teams) return false;

            // Must have future draft time (or no draft time set yet)
            if (league.live_draft_time && new Date(league.live_draft_time) < now) return false;

            return true;
        }).map(league => ({
            ...league,
            current_members: memberCountMap[league.league_id] || 0
        }));

        // Sort by draft time (nearest first), leagues without draft time go last
        eligibleLeagues.sort((a, b) => {
            if (!a.live_draft_time && !b.live_draft_time) return 0;
            if (!a.live_draft_time) return 1;
            if (!b.live_draft_time) return -1;
            return new Date(a.live_draft_time) - new Date(b.live_draft_time);
        });

        return NextResponse.json({ success: true, leagues: eligibleLeagues });

    } catch (error) {
        console.error('Unexpected error:', error);
        return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
    }
}
