import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { withApi, ApiError } from '@/lib/server/handler';

export const GET = withApi(async (request) => {
    const { searchParams } = new URL(request.url);
    const league_id = searchParams.get('league_id');
    const manager_id = searchParams.get('manager_id');
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!league_id || !manager_id) {
        throw new ApiError(400, '缺少聯盟編號或玩家編號');
    }

    // Fetch trades where the user is initiator or recipient
    // And status is pending or accepted
    const { data: trades, error } = await supabase
        .from('pending_trade')
        .select('id, status, initiator_manager_id, recipient_manager_id, initiator_player_ids, recipient_player_ids')
        .eq('league_id', league_id)
        .or(`initiator_manager_id.eq.${manager_id},recipient_manager_id.eq.${manager_id}`)
        .in('status', ['pending', 'accepted']);

    if (error) throw error;

    return { trades };
}, { label: 'trade/list' });
