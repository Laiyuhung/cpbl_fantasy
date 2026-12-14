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

        // 刪除與「同一個解凍日剩下的申請重編成 1..N」由資料庫函式 remove_waiver_claim 在同一個交易完成（只能刪自己的申請；#111）
        const { data: result, error: rpcError } = await supabase.rpc('remove_waiver_claim', { p_manager_id: manager_id, p_claim_id: claim_id });
        if (rpcError) {
            return NextResponse.json({ success: false, error: friendlyError(rpcError) }, { status: 500 });
        }
        if (!result?.ok) {
            return NextResponse.json({ success: false, error: result?.error || '取消失敗' }, { status: result?.status || 500 });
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

        // 依優先序排好後，整批交給資料庫函式 reorder_waiver_claims 一次改完（最多 100 筆、必須都是自己的待處理申請；#111）
        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (claims_order.length > 100 || claims_order.some((c) => !c || typeof c.id !== 'string' || !UUID_RE.test(c.id))) {
            return NextResponse.json({ success: false, error: '請求內容格式錯誤' }, { status: 400 });
        }
        const orderedIds = [...claims_order].sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0)).map((c) => c.id);
        const { data: result, error: rpcError } = await supabase.rpc('reorder_waiver_claims', { p_manager_id: manager_id, p_claim_ids: orderedIds });
        if (rpcError) {
            return NextResponse.json({ success: false, error: friendlyError(rpcError) }, { status: 500 });
        }
        if (!result?.ok) {
            return NextResponse.json({ success: false, error: result?.error || '排序失敗' }, { status: result?.status || 500 });
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}
