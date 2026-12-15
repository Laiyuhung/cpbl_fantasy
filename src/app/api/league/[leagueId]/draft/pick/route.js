import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { friendlyError } from '@/lib/shared/apiError'
import { isUuid } from '@/lib/shared/queryInput'

export async function POST(request, { params }) {
    const { leagueId } = await params;

    try {
        const body = await request.json();
        let { managerId, playerId } = body;
        const { errorResponse: authError, userId: selfId } = await requireSelf(managerId);
        if (authError) return authError;
        managerId = selfId;

        if (!isUuid(playerId)) {
            return NextResponse.json({ success: false, error: '找不到這位球員' }, { status: 400 });
        }

        // 輪到誰、球員有沒有被選走、外籍上限、寫入這一順位、下一位的時限：資料庫 draft_make_pick 在同一個交易內完成（#113）。
        // 與選秀引擎（draft_tick_league）用同一把鎖，手動選人與自動選人不會同時推進選秀。
        const { data: result, error: pickError } = await supabase.rpc('draft_make_pick', {
            p_league_id: leagueId,
            p_manager_id: managerId,
            p_player_id: playerId,
        });
        if (pickError) throw pickError;
        if (!result?.ok) {
            return NextResponse.json({ success: false, error: result?.error || '選秀失敗' }, { status: result?.status || 500 });
        }

        return NextResponse.json({ success: true });

    } catch (error) {
        console.error('Draft Pick Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
