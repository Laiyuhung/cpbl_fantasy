import { requireSelf } from '@/lib/server/auth';
import { loadTradeList } from '@/lib/server/loaders/tradeList';
import { withApi } from '@/lib/server/handler';
import { parseQuery, parseBody } from '@/lib/server/validate';

export const GET = withApi(async (request) => {
    const { league_id, manager_id } = parseQuery(request.url, {
        league_id: { type: 'uuid', label: '聯盟編號' },
        manager_id: { type: 'uuid', label: '玩家編號' },
    });
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    return loadTradeList(league_id, manager_id);
}, { label: 'trade/list' });
