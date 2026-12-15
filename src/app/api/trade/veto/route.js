import { requireSelf, requireLeagueMember, LEAGUE_ADMIN_ROLES } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { isTradeDeadlinePassed, TRADE_DEADLINE_PASSED_MESSAGE } from '@/lib/shared/tradeDeadline';
import { withApi, ApiError } from '@/lib/server/handler';
import { parseQuery, parseBody } from '@/lib/server/validate';

export const POST = withApi(async (req) => {
    let { trade_id, manager_id } = parseBody(await req.json(), {
        trade_id: { type: 'string', label: '交易編號', max: 100 },
        manager_id: { type: 'uuid', label: '玩家編號', required: false },
    });
    const { errorResponse: authError, userId: selfId } = await requireSelf(manager_id);
    if (authError) return authError;
    manager_id = selfId;

    // 1. Fetch Trade
    const { data: trade, error: fetchError } = await supabase
        .from('pending_trade')
        .select('league_id, status, veto_votes, initiator_manager_id, recipient_manager_id')
        .eq('id', trade_id)
        .single();

    if (fetchError || !trade) {
        throw new ApiError(404, '找不到這筆交易');
    }

    if (trade.status !== 'accepted') {
        throw new ApiError(400, '這筆交易目前不是已接受狀態');
    }

    // 2. Fetch League Settings (for Review Rule)
    const { data: settings } = await supabase
        .from('league_settings')
        .select('trade_review, trade_end_date')
        .eq('league_id', trade.league_id)
        .single();

    // 交易截止日過了，這筆已接受的交易不會再履行（資料庫會自動取消），否決已經沒有意義
    if (settings && isTradeDeadlinePassed(settings.trade_end_date)) {
        throw new ApiError(400, TRADE_DEADLINE_PASSED_MESSAGE);
    }

    const reviewRule = settings?.trade_review || 'League votes';

    if (reviewRule === 'No review') {
        throw new ApiError(400, '這個聯盟沒有開啟否決功能');
    }

    // 3. 必須是這個聯盟的成員（查不到成員不再預設當成一般成員，直接拒絕）
    const { role, errorResponse: memberError } = await requireLeagueMember(trade.league_id);
    if (memberError) return memberError;

    // 交易的當事人（發起人與接收人）不能否決自己的交易
    if (manager_id === trade.initiator_manager_id || manager_id === trade.recipient_manager_id) {
        throw new ApiError(403, '交易的雙方不能否決自己的交易');
    }

    // 4. Validate Permission：「由管理員審核」時，Commissioner 與 Co-Commissioner 都可以（與其他地方的角色判斷一致）
    if (reviewRule === 'Commissioner reviews' && !LEAGUE_ADMIN_ROLES.includes(role)) {
        throw new ApiError(403, '只有管理員可以否決交易');
    }

    // 5. Check if already voted
    const currentVotes = trade.veto_votes || [];
    if (currentVotes.includes(manager_id)) {
        throw new ApiError(400, '你已經投過票了');
    }

    // 6. Append Vote：資料庫一次寫入（兩個人同時投票不會互相覆蓋）。
    // 只有這一條路徑：函式出錯（含權限或設定錯誤）一律往上丟成 500 留下 log，不退回「讀出再寫回」的舊做法（#207）。
    const { data: votes, error: rpcError } = await supabase.rpc('trade_add_veto', { p_trade: trade_id, p_manager: manager_id });
    if (rpcError) throw rpcError;
    if (!votes) throw new ApiError(409, '投票沒有成功：你已經投過票，或這筆交易的狀態已經改變');
    return { veto_votes: votes };
}, { label: 'trade/veto' });
