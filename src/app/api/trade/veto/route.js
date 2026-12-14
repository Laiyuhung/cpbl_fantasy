import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { isTradeDeadlinePassed, TRADE_DEADLINE_PASSED_MESSAGE } from '@/lib/shared/tradeDeadline';
import { withApi, ApiError } from '@/lib/server/handler';

export const POST = withApi(async (req) => {
    const body = await req.json();
    const { trade_id, manager_id } = body;
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!trade_id || !manager_id) {
        throw new ApiError(400, '缺少必要欄位');
    }

    // 1. Fetch Trade
    const { data: trade, error: fetchError } = await supabase
        .from('pending_trade')
        .select('league_id, status, veto_votes')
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

    // 3. Fetch Member Role
    const { data: member } = await supabase
        .from('league_members')
        .select('role')
        .eq('league_id', trade.league_id)
        .eq('manager_id', manager_id)
        .single();

    const role = member?.role || 'member';
    const isCommish = role === 'Commissioner';

    // 4. Validate Permission
    if (reviewRule === 'Commissioner reviews' && !isCommish) {
        throw new ApiError(403, '只有管理員可以否決交易');
    }

    // 5. Check if already voted
    const currentVotes = trade.veto_votes || [];
    if (currentVotes.includes(manager_id)) {
        throw new ApiError(400, '你已經投過票了');
    }

    // 6. Append Vote：資料庫一次寫入（兩個人同時投票不會互相覆蓋）
    const { data: votes, error: rpcError } = await supabase.rpc('trade_add_veto', { p_trade: trade_id, p_manager: manager_id });
    if (!rpcError) {
        if (!votes) throw new ApiError(409, '投票沒有成功：你已經投過票，或這筆交易的狀態已經改變');
        return { veto_votes: votes };
    }
    // 資料庫還沒執行 20270119_db_hardening.sql（函式不存在）：退回原本「讀出再寫回」的做法
    if (!/trade_add_veto|PGRST202|42883/.test(`${rpcError.code || ''} ${rpcError.message || ''}`)) throw rpcError;
    const newVotes = [...currentVotes, manager_id];
    const { error: updateError } = await supabase
        .from('pending_trade')
        .update({ veto_votes: newVotes })
        .eq('id', trade_id);
    if (updateError) throw updateError;

    return { veto_votes: newVotes };
}, { label: 'trade/veto' });
