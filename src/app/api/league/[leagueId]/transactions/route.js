import supabase from '@/lib/server/supabaseAdmin';
import { requireLeagueMember } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import { pagedQuery } from '@/lib/server/pagedQuery'
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import { withTiming } from '@/lib/server/handler'

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;

    try {
        // 1. Fetch transactions and waiver claims
        const [transRes, waiverRes, membersRes] = await Promise.all([
            pagedQuery(() => supabase
                .from('transactions')
                .select('*')
                .eq('league_id', leagueId)
                .order('transaction_time', { ascending: false })
                .order('transaction_id', { ascending: false })),
            supabase
                .from('waiver_claims')
                .select('*')
                .eq('league_id', leagueId)
                .not('status', 'in', '("pending","canceled")')
                .lte('off_waiver', taiwanToday())
                .order('updated_at', { ascending: false }),
            supabase
                .from('league_members')
                .select('manager_id, nickname')
                .eq('league_id', leagueId)
        ]);

        if (transRes.error) throw transRes.error;
        if (waiverRes.error) throw waiverRes.error;
        if (membersRes.error) throw membersRes.error;

        // 2. Fetch all relevant player names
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
            const { data: batterPos } = await supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', Array.from(playerIds));
            const { data: pitcherPos } = await supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', Array.from(playerIds));

            const posMap = {};
            batterPos?.forEach(p => posMap[p.player_id] = p.position_list);
            pitcherPos?.forEach(p => posMap[p.player_id] = p.position_list);

            if (!pError && players) {
                players.forEach(p => {
                    playerMap[p.player_id] = {
                        ...p,
                        position_list: posMap[p.player_id]
                    };
                });
            }
        }

        // 3. Map nicknames
        const memberMap = {};
        membersRes.data.forEach(m => memberMap[m.manager_id] = m.nickname);

        // 4. Enrich data
        const enrichedTransactions = transRes.data.map(t => ({
            ...t,
            player: playerMap[t.player_id] || { name: 'Unknown' },
            manager: { nickname: memberMap[t.manager_id] || 'Unknown' }
        }));

        const enrichedWaivers = waiverRes.data.map(w => ({
            ...w,
            player: playerMap[w.player_id] || { name: 'Unknown' },
            drop_player: w.drop_player_id ? (playerMap[w.drop_player_id] || { name: 'Unknown' }) : null,
            manager: { nickname: memberMap[w.manager_id] || 'Unknown' }
        }));

        return NextResponse.json({
            success: true,
            transactions: enrichedTransactions,
            waivers: enrichedWaivers
        });
    } catch (err) {
        console.error('Error fetching transactions/waivers:', err);
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
