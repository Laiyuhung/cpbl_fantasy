import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { getActiveRosterLimit } from '@/lib/shared/rosterSlots';
import { friendlyError } from '@/lib/shared/apiError'

export async function POST(request, { params }) {
    const { leagueId } = await params;

    try {
        const body = await request.json().catch(() => ({})); // Handle empty body
        const { managerId } = body;
        const { errorResponse: authError } = await requireSelf(managerId);
        if (authError) return authError;

        // 0. Verify Commissioner Role
        if (managerId) {
            const { data: member } = await supabase
                .from('league_members')
                .select('role')
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .single();

            if (member?.role !== 'Commissioner' && member?.role !== 'Co-Commissioner') {
                return NextResponse.json({ success: false, error: '只有管理員可以初始化選秀' }, { status: 403 });
            }
        }
        // Note: If no managerId provided, we assume it's an internal call or fail? 
        // User requested "Only admin can execute". So requiring managerId is safer.
        else {
            return NextResponse.json({ success: false, error: '缺少玩家編號' }, { status: 400 });
        }

        // 0.3 Check if draft already generated
        const { count: pickCount } = await supabase
            .from('draft_picks')
            .select('*', { count: 'exact', head: true })
            .eq('league_id', leagueId);

        if (pickCount > 0) {
            return NextResponse.json({
                success: false,
                error: '選秀順序已經產生過了',
                code: 'DRAFT_EXISTS'
            }, { status: 400 });
        }

        // 0.5. Check if league is finalized (exists in league_finalized_status table)
        const { data: finalizedStatus } = await supabase
            .from('league_finalized_status')
            .select('id')
            .eq('league_id', leagueId)
            .single();

        if (!finalizedStatus) {
            return NextResponse.json({
                success: false,
                error: '聯盟必須先鎖定隊伍名單，才能產生選秀順序'
            }, { status: 400 });
        }

        // 1. Get League Settings & Members
        const { data: members, error: membersError } = await supabase
            .from('league_members')
            .select('manager_id, nickname')
            .eq('league_id', leagueId)
            // Keep stable base order before shuffle for reproducibility in debugging
            .order('joined_at', { ascending: true });

        if (membersError || !members || members.length === 0) {
            return NextResponse.json({ success: false, error: '沒有找到成員' }, { status: 400 });
        }

        const { data: settings } = await supabase
            .from('league_settings')
            .select('roster_positions, live_draft_time, live_draft_pick_time')
            .eq('league_id', leagueId)
            .single();

        if (!settings) {
            return NextResponse.json({ success: false, error: '找不到設定' }, { status: 400 });
        }

        // 1.5 Randomize draft order (Fisher-Yates shuffle)
        const shuffledMembers = [...members];
        for (let i = shuffledMembers.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffledMembers[i], shuffledMembers[j]] = [shuffledMembers[j], shuffledMembers[i]];
        }

        // 2. Calculate Total Rounds：NA 格不算選秀輪數
        const totalRounds = getActiveRosterLimit(settings.roster_positions || {});

        // 3. 產生蛇形順位、設定狀態與第 1 順位時限：資料庫 draft_init 在同一個交易內完成（#113）。
        // 失敗整段回滾——不會再出現「舊順位已刪、新順位沒寫進去」的聯盟；同時有人重複初始化由函式的鎖擋下。
        const teamCount = shuffledMembers.length;
        const { data: initResult, error: initError } = await supabase.rpc('draft_init', {
            p_league_id: leagueId,
            p_total_rounds: totalRounds,
            p_manager_order: shuffledMembers.map((m) => m.manager_id),
        });
        if (initError) throw initError;
        if (!initResult?.ok) {
            return NextResponse.json(
                { success: false, error: initResult?.error || '初始化失敗', ...(initResult?.code ? { code: initResult.code } : {}) },
                { status: initResult?.status || 500 }
            );
        }

        return NextResponse.json({
            success: true,
            message: `選秀已初始化：${teamCount} 隊、共 ${totalRounds} 輪`,
            total_picks: initResult.total_picks
        });

    } catch (error) {
        console.error('Draft Init Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
