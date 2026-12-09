import { requireSelf } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getActiveRosterLimit } from '@/lib/rosterSlots';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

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

        // 3. Generate Picks (Snake Draft)
        const picks = [];
        const teamCount = shuffledMembers.length;
        let globalPickCount = 1;

        for (let round = 1; round <= totalRounds; round++) {
            const isEven = round % 2 === 0;
            const roundPicks = [];
            for (let i = 0; i < teamCount; i++) {
                const teamIndex = isEven ? (teamCount - 1 - i) : i;
                const manager = shuffledMembers[teamIndex];

                roundPicks.push({
                    league_id: leagueId,
                    round_number: round,
                    pick_number: globalPickCount,
                    manager_id: manager.manager_id,
                    is_auto_picked: false
                });
                globalPickCount++;
            }
            picks.push(...roundPicks);
        }

        // 4. Transaction: Clear old picks -> Insert new
        await supabase.from('draft_picks').delete().eq('league_id', leagueId);

        const { error: insertError } = await supabase
            .from('draft_picks')
            .insert(picks);

        if (insertError) throw insertError;

        // Ensure status is 'pre-draft' (waiting for time)
        await supabase.from('league_statuses').update({ status: 'pre-draft' }).eq('league_id', leagueId);

        // Set deadline for pick 1 if live_draft_time is configured
        if (settings.live_draft_time && settings.live_draft_pick_time) {
            // Parse live_draft_pick_time (e.g., "1 Minute", "30 Seconds")
            const pickTimeStr = settings.live_draft_pick_time.toLowerCase();
            let durationSeconds = 60; // Default 1 minute

            if (pickTimeStr.includes('second')) {
                durationSeconds = parseInt(pickTimeStr) || 30;
            } else if (pickTimeStr.includes('minute')) {
                durationSeconds = (parseInt(pickTimeStr) || 1) * 60;
            }
            durationSeconds += 10;

            // Calculate deadline = live_draft_time + pick_time
            const startTime = new Date(settings.live_draft_time);
            const deadline = new Date(startTime.getTime() + durationSeconds * 1000);

            await supabase
                .from('draft_picks')
                .update({ deadline: deadline.toISOString() })
                .eq('league_id', leagueId)
                .eq('pick_number', 1);

            console.log(`[Draft Init] Set pick 1 deadline to ${deadline.toISOString()} (start: ${settings.live_draft_time} + ${durationSeconds}s)`);
        }

        return NextResponse.json({
            success: true,
            message: `選秀已初始化：${teamCount} 隊、共 ${totalRounds} 輪`,
            total_picks: picks.length
        });

    } catch (error) {
        console.error('Draft Init Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
