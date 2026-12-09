import { requireSelf } from '@/lib/auth';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isTradeDeadlinePassed, TRADE_DEADLINE_PASSED_MESSAGE } from '@/lib/tradeDeadline';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function POST(req) {
    try {
        const body = await req.json();
        const { trade_id, manager_id } = body;
        const { errorResponse: authError } = await requireSelf(manager_id);
        if (authError) return authError;

        if (!trade_id || !manager_id) {
            return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
        }

        // 1. Fetch Trade
        const { data: trade, error: fetchError } = await supabase
            .from('pending_trade')
            .select('league_id, status, veto_votes')
            .eq('id', trade_id)
            .single();

        if (fetchError || !trade) {
            return NextResponse.json({ success: false, error: '找不到這筆交易' }, { status: 404 });
        }

        if (trade.status !== 'accepted') {
            return NextResponse.json({ success: false, error: '這筆交易目前不是已接受狀態' }, { status: 400 });
        }

        // 2. Fetch League Settings (for Review Rule)
        const { data: settings } = await supabase
            .from('league_settings')
            .select('trade_review, trade_end_date')
            .eq('league_id', trade.league_id)
            .single();

        // 交易截止日過了，這筆已接受的交易不會再履行（資料庫會自動取消），否決已經沒有意義
        if (settings && isTradeDeadlinePassed(settings.trade_end_date)) {
            return NextResponse.json({ success: false, error: TRADE_DEADLINE_PASSED_MESSAGE }, { status: 400 });
        }

        const reviewRule = settings?.trade_review || 'League votes';

        if (reviewRule === 'No review') {
            return NextResponse.json({ success: false, error: '這個聯盟沒有開啟否決功能' }, { status: 400 });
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
            return NextResponse.json({ success: false, error: '只有管理員可以否決交易' }, { status: 403 });
        }

        // 5. Check if already voted
        const currentVotes = trade.veto_votes || [];
        if (currentVotes.includes(manager_id)) {
            return NextResponse.json({ success: false, error: '你已經投過票了' }, { status: 400 });
        }

        // 6. Append Vote
        const newVotes = [...currentVotes, manager_id];

        const { error: updateError } = await supabase
            .from('pending_trade')
            .update({ veto_votes: newVotes })
            .eq('id', trade_id);

        if (updateError) {
            return NextResponse.json({ success: false, error: friendlyError(updateError) }, { status: 500 });
        }

        return NextResponse.json({ success: true, veto_votes: newVotes });

    } catch (error) {
        console.error('Veto API Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
