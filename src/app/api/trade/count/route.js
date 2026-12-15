import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { withApi } from '@/lib/server/handler';
import { parseQuery, parseBody } from '@/lib/server/validate';

export const GET = withApi(async (request) => {
    let { league_id, manager_id } = parseQuery(request.url, {
        league_id: { type: 'uuid', label: '聯盟編號' },
        manager_id: { type: 'uuid', label: '玩家編號', required: false },
    });
    const { errorResponse: authError, userId: selfId } = await requireSelf(manager_id);
    if (authError) return authError;
    manager_id = selfId;

    // Count pending trades where user is initiator OR recipient
    const { count, error } = await supabase
        .from('pending_trade')
        .select('*', { count: 'exact', head: true })
        .eq('league_id', league_id)
        .in('status', ['pending', 'accepted'])
        .or(`initiator_manager_id.eq.${manager_id},recipient_manager_id.eq.${manager_id}`);

    if (error) throw error;

    return { count: count || 0 };
});
