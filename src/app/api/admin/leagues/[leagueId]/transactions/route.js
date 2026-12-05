import { NextResponse } from 'next/server';
import supabase from '../../../../../../lib/supabaseServer';
import { getSessionUserId } from '@/lib/auth';
import { buildRosterPercentageMap } from '@/lib/rosterPercentage';
import { pagedQuery } from '@/lib/pagedQuery'

export async function GET(request, { params }) {
    try {
        const { leagueId } = await params;

        // 1. Admin check
        const loggedInManagerId = await getSessionUserId();

        if (!loggedInManagerId) {
            return NextResponse.json({ success: false, error: 'Unauthorized: No user cookie' }, { status: 401 });
        }

        const { data: adminRecord, error: adminError } = await supabase
            .from('admin')
            .select('manager_id')
            .eq('manager_id', loggedInManagerId)
            .single();

        if (adminError || !adminRecord) {
            return NextResponse.json({ success: false, error: 'Unauthorized: Admin access required.' }, { status: 403 });
        }

        // 2. Fetch transactions and waiver claims (Mimicking Overview)
        const [transRes, waiverRes, membersRes, priorityRes, rosterRes, leagueRes, testLeagueRes, leagueStatusRes] = await Promise.all([
            pagedQuery(() => supabase
                .from('transactions_2026')
                .select('*')
                .eq('league_id', leagueId)
                .order('transaction_time', { ascending: false })
                .order('transaction_id', { ascending: false })),
            supabase
                .from('waiver_claims')
                .select('*')
                .eq('league_id', leagueId)
                .order('status', { ascending: false })
                .order('off_waiver', { ascending: false }),
            supabase
                .from('league_members')
                .select('manager_id, nickname')
                .eq('league_id', leagueId),
            supabase
                .from('waiver_priority')
                .select('manager_id, rank')
                .eq('league_id', leagueId),
            pagedQuery(() => supabase
                .from('league_player_ownership')
                .select('player_id, league_id')
                .order('id', { ascending: true })),
            supabase
                .from('league_settings')
                .select('league_id'),
            supabase
                .from('test_league')
                .select('league_id'),
            supabase
                .from('league_statuses')
                .select('league_id, status')
        ]);

        if (transRes.error) throw transRes.error;
        if (waiverRes.error) throw waiverRes.error;
        if (membersRes.error) throw membersRes.error;

        const rosterPercentageMap = buildRosterPercentageMap({
            rosterRows: rosterRes.data || [],
            leagueRows: leagueRes.data || [],
            statusRows: leagueStatusRes.data || [],
            testLeagueRows: testLeagueRes.data || [],
        });

        // 4. Fetch all relevant player names
        const playerIds = new Set();
        transRes.data.forEach(t => {
            if (t.player_id) playerIds.add(t.player_id);
        });
        waiverRes.data.forEach(w => {
            if (w.player_id) playerIds.add(w.player_id);
            if (w.drop_player_id) playerIds.add(w.drop_player_id);
        });

        let playerMap = {};
        if (playerIds.size > 0) {
            const { data: players, error: pError } = await supabase
                .from('player_list')
                .select('player_id, name, batter_or_pitcher, team')
                .in('player_id', Array.from(playerIds));

            // Fetch positions too for better modal display
            const { data: batterPos } = await supabase.from('v_batter_positions').select('*').in('player_id', Array.from(playerIds));
            const { data: pitcherPos } = await supabase.from('v_pitcher_positions').select('*').in('player_id', Array.from(playerIds));

            const posMap = {};
            if (batterPos) batterPos.forEach(p => posMap[p.player_id] = p.position_list);
            if (pitcherPos) pitcherPos.forEach(p => posMap[p.player_id] = p.position_list);

            if (!pError && players) {
                players.forEach(p => {
                    playerMap[p.player_id] = {
                        ...p,
                        position_list: posMap[p.player_id],
                        roster_percentage: rosterPercentageMap[p.player_id] ?? 0
                    };
                });
            }
        }

        // 5. Map nicknames
        const memberMap = {};
        membersRes.data.forEach(m => memberMap[m.manager_id] = m.nickname);

        // 6. Enrich data
        const enrichedTransactions = transRes.data.map(t => ({
            ...t,
            player: playerMap[t.player_id] || { name: 'Unknown' },
            manager: { nickname: memberMap[t.manager_id] || 'Unknown' }
        }));

        const priorityMap = {};
        if (priorityRes && priorityRes.data) {
            priorityRes.data.forEach(p => priorityMap[p.manager_id] = p.rank);
        }

        const enrichedWaivers = waiverRes.data.map(w => ({
            ...w,
            player: playerMap[w.player_id] || { name: 'Unknown' },
            drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
            manager: { nickname: memberMap[w.manager_id] || 'Unknown' },
            waiver_priority: priorityMap[w.manager_id] || '-'
        }));

        // 7. Build waiver priority ranking table
        const priorityRankings = [];
        if (priorityRes && priorityRes.data) {
            priorityRes.data.forEach(p => {
                priorityRankings.push({
                    rank: p.rank,
                    nickname: memberMap[p.manager_id] || 'Unknown'
                });
            });
            priorityRankings.sort((a, b) => a.rank - b.rank);
        }

        return NextResponse.json({
            success: true,
            transactions: enrichedTransactions,
            waivers: enrichedWaivers,
            priorityRankings: priorityRankings,
            totalManagers: Object.keys(memberMap).length
        });

    } catch (error) {
        console.error('Admin transactions error:', error);
        return NextResponse.json({ success: false, error: 'Server error', details: error.message }, { status: 500 });
    }
}
