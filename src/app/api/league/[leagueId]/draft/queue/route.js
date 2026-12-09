import { requireSelf } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function GET(request, { params }) {
    const { leagueId } = await params;
    const { searchParams } = new URL(request.url);
    const managerId = searchParams.get('managerId');
    const { errorResponse: authError } = await requireSelf(managerId);
    if (authError) return authError;

    if (!managerId) {
        return NextResponse.json({ success: false, error: '缺少玩家編號' }, { status: 400 });
    }

    try {
        const { data: queue, error } = await supabase
            .from('draft_queues')
            .select(`
                queue_id,
                player_id,
                rank_order,
                player:player_list(name, team, identity)
            `)
            .eq('league_id', leagueId)
            .eq('manager_id', managerId)
            .order('rank_order', { ascending: true });

        if (error) throw error;

        // Auto-cleanup: Check if any queued players are already taken
        const { data: takenPicks } = await supabase
            .from('draft_picks')
            .select('player_id')
            .eq('league_id', leagueId)
            .not('player_id', 'is', null);

        if (takenPicks && takenPicks.length > 0) {
            const takenSet = new Set(takenPicks.map(p => p.player_id));
            const validQueue = [];
            const toDelete = [];

            queue.forEach(item => {
                if (takenSet.has(item.player_id)) {
                    toDelete.push(item.queue_id);
                } else {
                    validQueue.push(item);
                }
            });

            if (toDelete.length > 0) {
                await supabase.from('draft_queues').delete().in('queue_id', toDelete);
                // Re-assign ranks
                const updates = validQueue.map((item, index) => ({
                    queue_id: item.queue_id,
                    rank_order: index + 1
                }));
                for (const up of updates) {
                    await supabase.from('draft_queues').update({ rank_order: up.rank_order }).eq('queue_id', up.queue_id);
                }
                return NextResponse.json({ success: true, queue: validQueue.map((item, i) => ({ ...item, rank_order: i + 1 })) });
            }
        }

        return NextResponse.json({ success: true, queue });
    } catch (error) {
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}

export async function POST(request, { params }) {
    const { leagueId } = await params;
    try {
        const body = await request.json();
        const { managerId, playerId } = body;
        const { errorResponse: authError } = await requireSelf(managerId);
        if (authError) return authError;

        // Get max rank
        const { data: maxRankData } = await supabase
            .from('draft_queues')
            .select('rank_order')
            .eq('league_id', leagueId)
            .eq('manager_id', managerId)
            .order('rank_order', { ascending: false })
            .limit(1);

        const nextRank = (maxRankData && maxRankData.length > 0) ? maxRankData[0].rank_order + 1 : 1;

        const { error } = await supabase
            .from('draft_queues')
            .insert({
                league_id: leagueId,
                manager_id: managerId,
                player_id: playerId,
                rank_order: nextRank
            });

        if (error) throw error;

        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
    const { leagueId } = await params;
    try {
        const body = await request.json();
        const { items } = body; // Array of { queue_id, rank_order }

        // 只能調整自己的選秀佇列
        const { userId: sessionUserId, errorResponse: queueAuthError } = await requireSelf();
        if (queueAuthError) return queueAuthError;

        if (!items || !Array.isArray(items)) {
            return NextResponse.json({ success: false, error: '項目內容格式錯誤' }, { status: 400 });
        }

        for (const item of items) {
            await supabase
                .from('draft_queues')
                .update({ rank_order: item.rank_order })
                .eq('queue_id', item.queue_id)
                .eq('league_id', leagueId)
                .eq('manager_id', sessionUserId);
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const { leagueId } = await params;
    try {
        const body = await request.json();
        const { queueId } = body;

        // 只能刪除自己選秀佇列裡的項目
        const { userId: sessionUserId, errorResponse: queueAuthError } = await requireSelf();
        if (queueAuthError) return queueAuthError;

        const { error } = await supabase
            .from('draft_queues')
            .delete()
            .eq('queue_id', queueId)
            .eq('league_id', leagueId)
            .eq('manager_id', sessionUserId);

        if (error) throw error;

        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
