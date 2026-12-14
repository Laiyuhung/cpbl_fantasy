import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { requireLeagueRole, requireLeagueReadable } from '@/lib/server/auth';
import { validateDraftTime, draftSlotDbError } from '@/lib/shared/draftSlots';
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanDateTimeToUtc } from '@/lib/shared/taiwanDate'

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

// GET: Check if league has a draft reset record
export async function GET(request, { params }) {
    try {
        const { leagueId } = await params;
        const { errorResponse: readError } = await requireLeagueReadable(leagueId);
        if (readError) return readError;

        const { status, error: statusError } = await getLeagueStatus(leagueId);
        if (statusError) {
            return NextResponse.json({ success: false, error: friendlyError(statusError) }, { status: 500 });
        }

        if (status !== 'pre-season') {
            return NextResponse.json({
                success: true,
                needsReset: false,
                resetRecord: null,
            });
        }

        const { data, error } = await supabase
            .from('league_draft_reset')
            .select('*')
            .eq('league_id', leagueId)
            .order('reset_at', { ascending: false })
            .limit(1);

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
        }

        return NextResponse.json({
            success: true,
            needsReset: data && data.length > 0,
            resetRecord: data?.[0] || null,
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

        const { status, error: statusError } = await getLeagueStatus(leagueId);
        if (statusError) {
            return NextResponse.json({ success: false, error: friendlyError(statusError) }, { status: 500 });
        }

        if (status !== 'pre-season') {
            return NextResponse.json(
                { success: false, error: '只有聯盟處於季前狀態時才能重設選秀' },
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

        // Update league_settings with the new draft time
        const { error: updateError } = await supabase
            .from('league_settings')
            .update({ live_draft_time: d.toISOString() })
            .eq('league_id', leagueId);

        if (updateError) {
            // 資料庫在寫入當下擋下的選秀時段（兩人同時搶同一個空位）
            const slotError = draftSlotDbError(updateError);
            if (slotError) return NextResponse.json({ success: false, error: slotError.error }, { status: slotError.status });
            return NextResponse.json({ success: false, error: friendlyError(updateError) }, { status: 500 });
        }

        // Delete the reset record(s) for this league
        const { error: deleteError } = await supabase
            .from('league_draft_reset')
            .delete()
            .eq('league_id', leagueId);

        if (deleteError) {
            console.error('Failed to delete draft reset record:', deleteError);
        }

        // Update league status back to pre-draft
        const { error: statusUpdateError } = await supabase
            .from('league_statuses')
            .update({ status: 'pre-draft' })
            .eq('league_id', leagueId);

        if (statusUpdateError) {
            console.error('Failed to update league status:', statusUpdateError);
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
