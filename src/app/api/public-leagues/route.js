import supabase from '@/lib/server/supabaseAdmin';
import { getTestLeagueIds } from '@/lib/server/testData';
import { NextResponse } from 'next/server';
import { pagedQuery } from '@/lib/server/pagedQuery';

export async function GET() {
    try {
        // Step 0：先縮小集合——可加入的聯盟一定是「還沒選秀」的，只取這些聯盟的 id，
        // 後面的查詢都只帶這一小串 id（以前是先撈歷年所有公開聯盟，查詢量與網址長度隨聯盟總數成長）（#238）
        const { data: preDraftRows, error: statusError } = await supabase
            .from('league_statuses')
            .select('league_id, status')
            .eq('status', 'pre-draft');
        if (statusError) {
            console.error('Error fetching statuses:', statusError);
            return NextResponse.json({ success: false, error: '讀取狀態失敗' }, { status: 500 });
        }
        const preDraftIds = (preDraftRows || []).map(s => s.league_id);
        if (preDraftIds.length === 0) {
            return NextResponse.json({ success: true, leagues: [] });
        }

        // Step 1: 這些聯盟裡設為公開的
        const { data: publicLeagues, error: leaguesError } = await supabase
            .from('league_settings')
            .select('league_id, league_name, max_teams, scoring_type, draft_type, playoffs, created_at, live_draft_time')
            .eq('make_league_publicly_viewable', 'Yes')
            .in('league_id', preDraftIds);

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

        // Steps 2–4：互不依賴，同時查
        const [finalizedRes, membersRes, invitesRes] = await Promise.all([
            // 已定案的聯盟（要排除）
            supabase.from('league_finalized_status').select('league_id').in('league_id', leagueIds),
            // 成員：一次拿 league_id + manager_id，算人數與「邀請中的人是不是已經在聯盟裡」都用它（分頁讀完，避免超過 1000 列被靜默截斷）
            pagedQuery(() => supabase.from('league_members').select('league_id, manager_id').in('league_id', leagueIds).order('league_id', { ascending: true }).order('manager_id', { ascending: true })),
            supabase.from('league_invites').select('league_id, manager_id').eq('status', 'pending').in('league_id', leagueIds),
        ]);

        const preDraftLeagueIds = new Set(preDraftIds);

        if (finalizedRes.error) {
            console.error('Error fetching finalized:', finalizedRes.error);
            // Continue even if error - just don't exclude any
        }
        const finalizedLeagueIds = new Set((finalizedRes.data || []).map(f => f.league_id));

        if (membersRes.error) {
            console.error('Error fetching members:', membersRes.error);
            return NextResponse.json({ success: false, error: '讀取成員失敗' }, { status: 500 });
        }
        const allMembers = membersRes.data || [];

        // Count members per league
        const memberCountMap = {};
        allMembers.forEach(m => {
            memberCountMap[m.league_id] = (memberCountMap[m.league_id] || 0) + 1;
        });

        // 邀請中的人先占席位（有人被邀請但還沒回覆時，這些席位不開放給公開加入）
        const reservedMap = {};
        if (!invitesRes.error) {
            const inLeague = new Set(allMembers.map(m => `${m.league_id}:${m.manager_id}`));
            (invitesRes.data || []).forEach(r => {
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
