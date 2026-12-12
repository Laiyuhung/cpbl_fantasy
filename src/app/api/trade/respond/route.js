import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { checkEliminatedStatus } from '@/lib/server/checkEliminated';
import { isTradeDeadlinePassed, TRADE_DEADLINE_PASSED_MESSAGE } from '@/lib/shared/tradeDeadline';
import { withApi, ApiError } from '@/lib/server/handler';

export const POST = withApi(async (request) => {
    const { trade_id, action, manager_id } = await request.json();
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!trade_id || !action || !manager_id) {
        throw new ApiError(400, '缺少必要欄位');
    }

    // 1. Fetch trade details
    const { data: trade, error: fetchError } = await supabase
        .from('pending_trade')
        .select('*')
        .eq('id', trade_id)
        .single();

    if (fetchError || !trade) {
        throw new ApiError(404, '找不到這筆交易');
    }

    if (trade.status !== 'pending') {
        throw new ApiError(400, '這筆交易已經處理完畢');
    }

    // Check if either party is eliminated
    if (trade.league_id) {
        const initiatorCheck = await checkEliminatedStatus(trade.league_id, trade.initiator_manager_id);
        if (initiatorCheck.isEliminated) {
            throw new ApiError(403, '交易發起人的隊伍已被淘汰');
        }

        const recipientCheck = await checkEliminatedStatus(trade.league_id, trade.recipient_manager_id);
        if (recipientCheck.isEliminated) {
            throw new ApiError(403, '交易對象的隊伍已被淘汰');
        }
    }

    // 2. Auth check
    const isInitiator = trade.initiator_manager_id === manager_id;
    const isRecipient = trade.recipient_manager_id === manager_id;

    if (action === 'cancel') {
        if (!isInitiator) throw new ApiError(403, '只有發起人可以取消');

        const { error: updateError } = await supabase
            .from('pending_trade')
            .update({ status: 'cancelled', updated_at: new Date() })
            .eq('id', trade_id);

        if (updateError) throw updateError;
        return { status: 'cancelled' };
    }

    if (action === 'reject') {
        if (!isRecipient) throw new ApiError(403, '只有收到提案的人可以拒絕');

        const { error: updateError } = await supabase
            .from('pending_trade')
            .update({ status: 'rejected', updated_at: new Date() })
            .eq('id', trade_id);

        if (updateError) throw updateError;
        return { status: 'rejected' };
    }

    if (action === 'accept') {
        if (!isRecipient) throw new ApiError(403, '只有收到提案的人可以接受');

        // Fetch league settings to determine review process
        const { data: leagueSettings, error: settingsError } = await supabase
            .from('league_settings')
            .select('*')
            .eq('league_id', trade.league_id)
            .single();

        if (settingsError || !leagueSettings) {
            console.error('Settings error:', settingsError);
            throw new ApiError(404, '找不到聯盟設定');
        }

        // 交易截止日過了（台灣日期）就不能再接受；這筆交易也不會履行，直接標成「超過交易大限自動取消」（和資料庫的 auto_cancel_expired_trades 同一個狀態）
        if (isTradeDeadlinePassed(leagueSettings.trade_end_date)) {
            await supabase.from('pending_trade').update({ status: 'auto canceled - deadline past', updated_at: new Date() }).eq('id', trade_id);
            throw new ApiError(400, TRADE_DEADLINE_PASSED_MESSAGE);
        }

        const tradeReview = leagueSettings.trade_review || 'League votes';
        const tradeRejectTimeStr = leagueSettings.trade_reject_time; // e.g. "1 day", "2 days"
        const tradeRejectPercentage = leagueSettings.trade_reject_percentage || '50%';

        // Calculate process_at time
        let processAt = new Date();

        // "抓league_settings.trade_reject_time傳換成小時加上去當作process_at (null視為0)"
        let additionalHours = 0;
        if (tradeRejectTimeStr) {
            const daysMatch = tradeRejectTimeStr.match(/(\d+)\s*days?/);
            if (daysMatch) {
                additionalHours = parseInt(daysMatch[1]) * 24;
            }
        }

        processAt.setHours(processAt.getHours() + additionalHours);

        // Update pending_trade
        // "然後不用trade_reject_time" -> We exclude trade_reject_time column update
        // "status改成accepted & pending votes" -> status: 'accepted'
        const { error: updateError } = await supabase
            .from('pending_trade')
            .update({
                status: 'accepted',
                updated_at: new Date(),
                accepted_at: new Date(),
                process_at: processAt,
                trade_review: tradeReview,
                trade_reject_percentage: tradeRejectPercentage
            })
            .eq('id', trade_id);

        if (updateError) {
            console.error('Update pending_trade error:', updateError);
            throw updateError;
        }

        return { status: 'accepted', message: '交易已接受，等待審核' };
    }

    throw new ApiError(400, '無效的動作');
}, { label: 'trade/respond' });
