import { requireSelf } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { checkEliminatedStatus } from '@/lib/checkEliminated';
import { isTradeDeadlinePassed, TRADE_DEADLINE_PASSED_MESSAGE } from '@/lib/tradeDeadline';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function POST(request) {
    try {
        const { trade_id, action, manager_id } = await request.json();
        const { errorResponse: authError } = await requireSelf(manager_id);
        if (authError) return authError;

        if (!trade_id || !action || !manager_id) {
            return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
        }

        // 1. Fetch trade details
        const { data: trade, error: fetchError } = await supabase
            .from('pending_trade')
            .select('*')
            .eq('id', trade_id)
            .single();

        if (fetchError || !trade) {
            return NextResponse.json({ success: false, error: '找不到這筆交易' }, { status: 404 });
        }

        if (trade.status !== 'pending') {
            return NextResponse.json({ success: false, error: '這筆交易已經處理完畢' }, { status: 400 });
        }

        // Check if either party is eliminated
        if (trade.league_id) {
            const initiatorCheck = await checkEliminatedStatus(trade.league_id, trade.initiator_manager_id);
            if (initiatorCheck.isEliminated) {
                return NextResponse.json({ success: false, error: '交易發起人的隊伍已被淘汰' }, { status: 403 });
            }

            const recipientCheck = await checkEliminatedStatus(trade.league_id, trade.recipient_manager_id);
            if (recipientCheck.isEliminated) {
                return NextResponse.json({ success: false, error: '交易對象的隊伍已被淘汰' }, { status: 403 });
            }
        }

        // 2. Auth check
        const isInitiator = trade.initiator_manager_id === manager_id;
        const isRecipient = trade.recipient_manager_id === manager_id;

        if (action === 'cancel') {
            if (!isInitiator) return NextResponse.json({ success: false, error: '只有發起人可以取消' }, { status: 403 });

            const { error: updateError } = await supabase
                .from('pending_trade')
                .update({ status: 'cancelled', updated_at: new Date() })
                .eq('id', trade_id);

            if (updateError) throw updateError;
            return NextResponse.json({ success: true, status: 'cancelled' });
        }

        if (action === 'reject') {
            if (!isRecipient) return NextResponse.json({ success: false, error: '只有收到提案的人可以拒絕' }, { status: 403 });

            const { error: updateError } = await supabase
                .from('pending_trade')
                .update({ status: 'rejected', updated_at: new Date() })
                .eq('id', trade_id);

            if (updateError) throw updateError;
            return NextResponse.json({ success: true, status: 'rejected' });
        }

        if (action === 'accept') {
            if (!isRecipient) return NextResponse.json({ success: false, error: '只有收到提案的人可以接受' }, { status: 403 });

            // Fetch league settings to determine review process
            const { data: leagueSettings, error: settingsError } = await supabase
                .from('league_settings')
                .select('*')
                .eq('league_id', trade.league_id)
                .single();

            if (settingsError || !leagueSettings) {
                console.error('Settings error:', settingsError);
                return NextResponse.json({ success: false, error: '找不到聯盟設定' }, { status: 404 });
            }

            // 交易截止日過了（台灣日期）就不能再接受；這筆交易也不會履行，直接標成「超過交易大限自動取消」（和資料庫的 auto_cancel_expired_trades 同一個狀態）
            if (isTradeDeadlinePassed(leagueSettings.trade_end_date)) {
                await supabase.from('pending_trade').update({ status: 'auto canceled - deadline past', updated_at: new Date() }).eq('id', trade_id);
                return NextResponse.json({ success: false, error: TRADE_DEADLINE_PASSED_MESSAGE }, { status: 400 });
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

            return NextResponse.json({ success: true, status: 'accepted', message: '交易已接受，等待審核' });
        }

        return NextResponse.json({ success: false, error: '無效的動作' }, { status: 400 });

    } catch (error) {
        console.error('Error responding to trade:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
