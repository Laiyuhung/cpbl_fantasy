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
