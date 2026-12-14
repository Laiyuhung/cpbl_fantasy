import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { requireLeagueRole, requireLeagueReadable } from '@/lib/server/auth';
import { validateDraftTime, draftSlotDbError } from '@/lib/shared/draftSlots';
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanDateTimeToUtc } from '@/lib/shared/taiwanDate'
import { DRAFT_RESET_STATUS, needsDraftReset } from '@/lib/shared/draftReset'

async function getLeagueStatus(leagueId) {
    const { data, error } = await supabase
        .from('league_statuses')
        .select('status')
        .eq('league_id', leagueId)
        .single();

    if (error) {
        return { status: null, error };
    }

    return { status: data?.status || null, error: null };
}

// 目前的重置狀態：聯盟狀態、選秀時間（被重置後是 NULL）、最近一筆重置紀錄
async function getResetState(leagueId) {
    const { status, error: statusError } = await getLeagueStatus(leagueId);
    if (statusError) return { error: statusError };
    if (status !== DRAFT_RESET_STATUS) return { status, needsReset: false, resetRecord: null };
    const [settingsRes, resetRes] = await Promise.all([
        supabase.from('league_settings').select('live_draft_time').eq('league_id', leagueId).maybeSingle(),
        supabase.from('league_draft_reset').select('*').eq('league_id', leagueId).order('reset_at', { ascending: false }).limit(1),
    ]);
    if (settingsRes.error || resetRes.error) return { error: settingsRes.error || resetRes.error };
    const resetRecord = resetRes.data?.[0] || null;
    return { status, resetRecord, needsReset: needsDraftReset({ status, liveDraftTime: settingsRes.data?.live_draft_time, hasResetRecord: Boolean(resetRecord) }) };
}

// GET: Check if league has a draft reset record
export async function GET(request, { params }) {
    try {
        const { leagueId } = await params;
        const { errorResponse: readError } = await requireLeagueReadable(leagueId);
        if (readError) return readError;

        const state = await getResetState(leagueId);
        if (state.error) {
            return NextResponse.json({ success: false, error: friendlyError(state.error) }, { status: 500 });
        }
        return NextResponse.json({
            success: true,
            needsReset: state.needsReset,
            resetRecord: state.needsReset ? state.resetRecord : null,
        });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}

// POST: Update the draft time and remove the reset record
export async function POST(request, { params }) {
    try {
        const { leagueId } = await params;
        const { newDraftTime } = await request.json();

        // 只有該聯盟的主委／副主委可以重設選秀時間
        const { errorResponse: roleError } = await requireLeagueRole(leagueId);
        if (roleError) return roleError;

        const state = await getResetState(leagueId);
        if (state.error) {
            return NextResponse.json({ success: false, error: friendlyError(state.error) }, { status: 500 });
        }
        if (!state.needsReset) {
            return NextResponse.json(
                { success: false, error: '這個聯盟目前沒有需要重新設定的選秀時間' },
                { status: 400 }
            );
        }

        if (!newDraftTime) {
            return NextResponse.json({ success: false, error: '請提供新的選秀時間' }, { status: 400 });
        }

        // Convert datetime-local (Taiwan time) to ISO UTC
        const [datePart, timePart] = newDraftTime.split('T');
        if (!datePart || !timePart) {
            return NextResponse.json({ success: false, error: '日期時間格式錯誤' }, { status: 400 });
        }
        const d = taiwanDateTimeToUtc(datePart, timePart);
        if (isNaN(d.getTime())) {
            return NextResponse.json({ success: false, error: '日期時間格式錯誤' }, { status: 400 });
        }

        // 選秀時段規則：只能整點／半點，同一時段最多 2 個聯盟（排除自己）
        const check = await validateDraftTime(supabase, d.toISOString(), leagueId);
        if (!check.ok) {
            return NextResponse.json({ success: false, error: check.error, conflicts: check.conflicts }, { status: check.status });
        }

        // Update league_settings with the new draft time：只在選秀時間仍是 NULL（還沒被別人設定）時寫入，避免和排程或另一位管理員互相覆蓋
        const { data: updated, error: updateError } = await supabase
            .from('league_settings')
            .update({ live_draft_time: d.toISOString() })
            .eq('league_id', leagueId)
            .is('live_draft_time', null)
            .select('league_id');

        if (updateError) {
            // 資料庫在寫入當下擋下的選秀時段（兩人同時搶同一個空位）
            const slotError = draftSlotDbError(updateError);
            if (slotError) return NextResponse.json({ success: false, error: slotError.error }, { status: slotError.status });
            return NextResponse.json({ success: false, error: friendlyError(updateError) }, { status: 500 });
        }

        if (!updated?.length) {
            return NextResponse.json({ success: false, error: '選秀時間剛剛已經被設定，請重新整理頁面' }, { status: 409 });
        }

        // Delete the reset record(s) for this league
        const { error: deleteError } = await supabase
            .from('league_draft_reset')
            .delete()
            .eq('league_id', leagueId);

        if (deleteError) {
            console.error('Failed to delete draft reset record:', deleteError);
        }

        return NextResponse.json({
            success: true,
            message: '選秀時間已更新',
            newDraftTime: d.toISOString(),
        });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}
