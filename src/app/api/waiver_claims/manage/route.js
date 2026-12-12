import { requireSelf } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanToday } from '@/lib/shared/taiwanDate'

// GET /api/waiver_claims/manage?league_id=...&manager_id=...
// Fetch pending waiver claims for a manager
export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const league_id = searchParams.get('league_id');
        const manager_id = searchParams.get('manager_id');
        const { errorResponse: authError } = await requireSelf(manager_id);
        if (authError) return authError;

        if (!league_id || !manager_id) {
            return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
        }

        const { data, error } = await supabase
            .from('waiver_claims')
            .select(`
        *,
        player:player_list!fk_waiver_player_add (name, team, identity),
        drop_player:player_list!fk_waiver_player_drop (name, team, identity)
      `)
            .eq('league_id', league_id)
            .eq('manager_id', manager_id)
            .eq('status', 'pending')
            .order('off_waiver', { ascending: true })
            .order('personal_priority', { ascending: true });

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
        }

        // 處理日期就是「今天」（台灣時間）的已處理申請（成功／失敗）也一併回傳；取消的不顯示
        const todayTW = taiwanToday();
        const { data: doneData, error: doneError } = await supabase
            .from('waiver_claims')
            .select(`
        *,
        player:player_list!fk_waiver_player_add (name, team, identity),
        drop_player:player_list!fk_waiver_player_drop (name, team, identity)
      `)
            .eq('league_id', league_id)
            .eq('manager_id', manager_id)
            .eq('off_waiver', todayTW)
            .neq('status', 'pending')
            .order('personal_priority', { ascending: true });

        if (doneError) {
            return NextResponse.json({ success: false, error: friendlyError(doneError) }, { status: 500 });
        }
        const done = (doneData || []).filter(c => !/^cancel/i.test(c.status || ''));

        // 同一位球員今天在這個聯盟的其他玩家的結果（只給已處理的，不洩漏還在排隊的申請；不含對方要 Drop 誰）
        const playerIds = [...new Set(done.map(c => c.player_id))];
        const othersByPlayer = {};
        if (playerIds.length > 0) {
            const { data: othersData } = await supabase
                .from('waiver_claims')
                .select('player_id, manager_id, status, waiver_rank, personal_priority')
                .eq('league_id', league_id)
                .eq('off_waiver', todayTW)
                .in('player_id', playerIds)
                .neq('manager_id', manager_id)
                .neq('status', 'pending');
            const finished = (othersData || []).filter(o => !/^cancel/i.test(o.status || ''));
            const mgrIds = [...new Set(finished.map(o => o.manager_id))];
            const nicknames = {};
            if (mgrIds.length > 0) {
                const { data: members } = await supabase
                    .from('league_members')
                    .select('manager_id, nickname')
                    .eq('league_id', league_id)
                    .in('manager_id', mgrIds);
                (members || []).forEach(m => { nicknames[m.manager_id] = m.nickname; });
            }
            finished.forEach(o => {
                (othersByPlayer[o.player_id] ||= []).push({
                    nickname: nicknames[o.manager_id] || '其他玩家',
                    status: o.status,
                    waiver_rank: o.waiver_rank ?? null,
                });
            });
            Object.values(othersByPlayer).forEach(list =>
                list.sort((a, b) => (a.waiver_rank ?? 999) - (b.waiver_rank ?? 999)));
        }
        const doneWithOthers = done.map(c => ({ ...c, others: othersByPlayer[c.player_id] || [] }));

        return NextResponse.json({ success: true, claims: [...(data || []), ...doneWithOthers] });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}

// DELETE /api/waiver_claims/manage
// Cancel a waiver claim
export async function DELETE(request) {
    try {
        const body = await request.json();
        const { claim_id, manager_id } = body;
        const { errorResponse: authError } = await requireSelf(manager_id);
        if (authError) return authError;

        if (!claim_id || !manager_id) {
            return NextResponse.json({ success: false, error: '缺少 claim_id 或 manager_id' }, { status: 400 });
        }

        // Verify ownership of the claim
        const { data: claim, error: fetchError } = await supabase
            .from('waiver_claims')
            .select('id, off_waiver, league_id')
            .eq('id', claim_id)
            .eq('manager_id', manager_id)
            .single();

        if (fetchError || !claim) {
            return NextResponse.json({ success: false, error: '找不到這筆申請，或你沒有權限' }, { status: 404 });
        }

        // Delete the claim
        const { error: deleteError } = await supabase
            .from('waiver_claims')
            .delete()
            .eq('id', claim_id);

        if (deleteError) {
            return NextResponse.json({ success: false, error: friendlyError(deleteError) }, { status: 500 });
        }

        // Reorder remaining claims for the same off_waiver date
        // Fetch remaining claims for this date/manager
        const { data: remainingClaims, error: remainingError } = await supabase
            .from('waiver_claims')
            .select('id, personal_priority')
            .eq('league_id', claim.league_id)
            .eq('manager_id', manager_id)
            .eq('status', 'pending');

        // Allow off_waiver to be null (though unlikely for waivers) or match
        let query = supabase.from('waiver_claims')
            .select('id, personal_priority')
            .eq('league_id', claim.league_id)
            .eq('manager_id', manager_id)
            .eq('status', 'pending');

        if (claim.off_waiver) {
            query = query.eq('off_waiver', claim.off_waiver);
        } else {
            query = query.is('off_waiver', null);
        }

        const { data: groupClaims, error: groupError } = await query.order('personal_priority', { ascending: true });

        if (!groupError && groupClaims) {
            // Re-assign priorities 1..N
            for (let i = 0; i < groupClaims.length; i++) {
                const c = groupClaims[i];
                const newPrior = i + 1;
                if (c.personal_priority !== newPrior) {
                    await supabase
                        .from('waiver_claims')
                        .update({ personal_priority: newPrior })
                        .eq('id', c.id);
                }
            }
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}

// PUT /api/waiver_claims/manage
// Reorder claims
export async function PUT(request) {
    try {
        const body = await request.json();
        const { claims_order, manager_id } = body;
        const { errorResponse: authError } = await requireSelf(manager_id);
        if (authError) return authError;
        // claims_order: [{ id: 'uuid', priority: 1 }, { id: 'uuid2', priority: 2 }]

        if (!claims_order || !Array.isArray(claims_order) || !manager_id) {
            return NextResponse.json({ success: false, error: '請求內容格式錯誤' }, { status: 400 });
        }

        // Validate all belong to manager
        // (Simplified: just try update with manager_id filter)

        for (const item of claims_order) {
            const { error } = await supabase
                .from('waiver_claims')
                .update({ personal_priority: item.priority })
                .eq('id', item.id)
                .eq('manager_id', manager_id)
                .eq('status', 'pending');

            if (error) {
                console.error('Reorder update failed for', item.id, error);
                throw error;
            }
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}
