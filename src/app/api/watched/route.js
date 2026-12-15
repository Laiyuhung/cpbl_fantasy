import { requireSelf, requireSelfInLeague } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';
import { friendlyError, ApiError } from '@/lib/shared/apiError'
import { loadWatched } from '@/lib/server/loaders/watched'

// GET - Fetch watched players for a manager in a league
export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const leagueId = searchParams.get('league_id');
        let managerId = searchParams.get('manager_id');
        const { errorResponse: authError, userId: selfId } = await requireSelfInLeague(managerId, leagueId);
        if (authError) return authError;
        managerId = selfId;

        try {
            return NextResponse.json(await loadWatched(leagueId, managerId));
        } catch (err) {
            if (err instanceof ApiError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
            throw err;
        }
    } catch (err) {
        console.error('Error in GET /api/watched:', err);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

// POST - Add a player to watchlist
export async function POST(request) {
    try {
        const body = await request.json();
        let { league_id, manager_id, player_id } = body;
        const { errorResponse: authError, userId: selfId } = await requireSelfInLeague(manager_id, league_id);
        if (authError) return authError;
        manager_id = selfId;

        if (!league_id || !manager_id || !player_id) {
            return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
        }

        const { data, error } = await supabase
            .from('watched_players')
            .insert({
                league_id,
                manager_id,
                player_id
            })
            .select()
            .single();

        if (error) {
            // Check if it's a unique constraint violation (already watched)
            if (error.code === '23505') {
                return NextResponse.json({ success: false, error: '這位球員已經在關注名單裡' }, { status: 409 });
            }
            console.error('Error adding to watchlist:', error);
            return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
        }

        return NextResponse.json({ success: true, watched: data });
    } catch (err) {
        console.error('Error in POST /api/watched:', err);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

// DELETE - Remove a player from watchlist
export async function DELETE(request) {
    try {
        const body = await request.json();
        let { league_id, manager_id, player_id } = body;
        const { errorResponse: authError2, userId: selfId } = await requireSelf(manager_id);
        if (authError2) return authError2;
        manager_id = selfId;

        if (!league_id || !manager_id || !player_id) {
            return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
        }

        const { error } = await supabase
            .from('watched_players')
            .delete()
            .eq('league_id', league_id)
            .eq('manager_id', manager_id)
            .eq('player_id', player_id);

        if (error) {
            console.error('Error removing from watchlist:', error);
            return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Error in DELETE /api/watched:', err);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
