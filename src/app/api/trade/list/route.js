import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { withApi } from '@/lib/server/handler';
import { parseQuery, parseBody } from '@/lib/server/validate';

export const GET = withApi(async (request) => {
    const { league_id, manager_id } = parseQuery(request.url, {
        league_id: { type: 'uuid', label: '聯盟編號' },
        manager_id: { type: 'uuid', label: '玩家編號' },
    });
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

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
