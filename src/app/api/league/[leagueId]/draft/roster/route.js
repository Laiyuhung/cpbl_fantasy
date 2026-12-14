import { computeDraftLayout } from '@/lib/server/draftAutoLayout';
import { requireLeagueReadable } from '@/lib/server/auth'
import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';

// 選秀陣容由選秀結果自動排位（不再由玩家手動指定）：盡量先發，放不下才放 BN。
export async function GET(request, { params }) {
    const { leagueId } = await params;
    const { searchParams } = new URL(request.url);
    const managerId = searchParams.get('manager_id');

    if (!leagueId || !managerId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
    }

    const { errorResponse: readError } = await requireLeagueReadable(leagueId);
    if (readError) return readError;

    try {
        const [picksRes, settingsRes] = await Promise.all([
            supabase
                .from('draft_picks')
                .select('pick_number, player_id, player:player_list(player_id, name, team, batter_or_pitcher, identity, original_name)')
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .not('player_id', 'is', null)
                .order('pick_number', { ascending: true }),
            supabase
                .from('league_settings')
                .select('roster_positions, foreigner_active_limit')
                .eq('league_id', leagueId)
                .maybeSingle(),
        ]);

        if (picksRes.error) {
            console.error('Error fetching draft picks for roster:', picksRes.error);
            return NextResponse.json({ success: false, error: '資料庫錯誤' }, { status: 500 });
        }

        const data = picksRes.data || [];
        const playerIds = [...new Set(data.map(item => item.player_id).filter(Boolean))];
        const [batterRes, pitcherRes] = playerIds.length > 0
            ? await Promise.all([
                supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds),
            ])
            : [{ data: [] }, { data: [] }];

        const positionMap = {};
        (batterRes.data || []).forEach(bp => { positionMap[bp.player_id] = bp.position_list; });
        (pitcherRes.data || []).forEach(pp => { positionMap[pp.player_id] = pp.position_list; });

        const players = data.map(item => ({
            player_id: item.player_id,
            pick_number: item.pick_number,
            name: item.player?.name,
            team: item.player?.team,
            batter_or_pitcher: item.player?.batter_or_pitcher,
            identity: item.player?.identity,
            original_name: item.player?.original_name,
            position_list: positionMap[item.player_id] || (item.player?.batter_or_pitcher === 'pitcher' ? 'P' : 'Util'),
        }));

        const limit = settingsRes.data?.foreigner_active_limit;
        const layout = computeDraftLayout(
            settingsRes.data?.roster_positions || {},
            players,
            limit === null || limit === undefined ? null : parseInt(limit, 10)
        );

        const assignments = players.map(p => ({
            assignment_id: `auto-${p.player_id}`,
            league_id: leagueId,
            manager_id: managerId,
            roster_slot: layout.get(p.player_id),
            ...p,
        }));

        return NextResponse.json({ success: true, assignments });
    } catch (error) {
        console.error('Error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
