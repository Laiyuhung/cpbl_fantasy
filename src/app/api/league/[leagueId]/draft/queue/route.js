import { requireSelf, requireSelfInLeague } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { friendlyError } from '@/lib/shared/apiError'

const MAX_QUEUE_ITEMS = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request, { params }) {
    const { leagueId } = await params;
    const { searchParams } = new URL(request.url);
    let managerId = searchParams.get('managerId');
    const { errorResponse: authError, userId: selfId } = await requireSelfInLeague(managerId, leagueId);
    if (authError) return authError;
    managerId = selfId;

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

        // 已經被選走的球員不顯示（GET 只讀不寫，#114）；資料庫裡的舊列不在讀取時清理，
        // 玩家重新排序（PUT）或移除（DELETE）時會自然整理，名次在回傳時重新編號。
        const { data: takenPicks } = await supabase
            .from('draft_picks')
            .select('player_id')
            .eq('league_id', leagueId)
            .not('player_id', 'is', null);

        if (takenPicks && takenPicks.length > 0) {
            const takenSet = new Set(takenPicks.map(p => p.player_id));
            const validQueue = (queue || []).filter(item => !takenSet.has(item.player_id));
            if (validQueue.length !== (queue || []).length) {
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
        let { managerId, playerId } = body;
        const { errorResponse: authError, userId: selfId } = await requireSelfInLeague(managerId, leagueId);
        if (authError) return authError;
        managerId = selfId;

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

        // #237：一次呼叫資料庫函式重排（依 rank_order 由小到大的順序），不再逐筆 update；數量有上限
        if (items.length > MAX_QUEUE_ITEMS) {
            return NextResponse.json({ success: false, error: `佇列項目太多（最多 ${MAX_QUEUE_ITEMS} 筆）` }, { status: 400 });
        }
        const ids = [];
        for (const item of items) {
            if (!item || typeof item.queue_id !== 'string' || !UUID_RE.test(item.queue_id) || !Number.isFinite(Number(item.rank_order))) {
                return NextResponse.json({ success: false, error: '項目內容格式錯誤' }, { status: 400 });
            }
            ids.push(item);
        }
        const queueIds = ids
            .map((item, i) => ({ id: item.queue_id, rank: Number(item.rank_order), i }))
            .sort((x, y) => x.rank - y.rank || x.i - y.i)
            .map((x) => x.id);

        const { error: reorderError } = await supabase.rpc('reorder_draft_queue', {
            p_league_id: leagueId,
            p_manager_id: sessionUserId,
            p_queue_ids: queueIds,
        });
        if (reorderError) throw reorderError;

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
