import { requireSelf } from '@/lib/auth';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { friendlyError } from '@/lib/apiError'

export async function GET(request) {
    const { searchParams } = new URL(request.url);
    const league_id = searchParams.get('league_id');
    const manager_id = searchParams.get('manager_id');
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!league_id || !manager_id) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
    }

    const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    try {
        // Fetch trades where the user is initiator or recipient
        // And status is pending or accepted
        const { data: trades, error } = await supabase
            .from('pending_trade')
            .select('id, status, initiator_manager_id, recipient_manager_id, initiator_player_ids, recipient_player_ids')
            .eq('league_id', league_id)
            .or(`initiator_manager_id.eq.${manager_id},recipient_manager_id.eq.${manager_id}`)
            .in('status', ['pending', 'accepted']);

        if (error) throw error;

        return NextResponse.json({ success: true, trades });
    } catch (error) {
        console.error('Error fetching trade list:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
