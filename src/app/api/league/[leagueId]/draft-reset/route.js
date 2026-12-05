import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { requireLeagueRole } from '@/lib/auth';
import { validateDraftTime, draftSlotDbError } from '@/lib/draftSlots';

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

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

        const { status, error: statusError } = await getLeagueStatus(leagueId);
        if (statusError) {
            return NextResponse.json({ success: false, error: statusError.message }, { status: 500 });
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
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        return NextResponse.json({
            success: true,
            needsReset: data && data.length > 0,
            resetRecord: data?.[0] || null,
        });
    } catch (err) {
        return NextResponse.json({ success: false, error: err.message }, { status: 500 });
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
            return NextResponse.json({ success: false, error: statusError.message }, { status: 500 });
        }

        if (status !== 'pre-season') {
            return NextResponse.json(
                { success: false, error: 'Draft reset is only available when league status is pre-season' },
                { status: 400 }
            );
        }

        if (!newDraftTime) {
            return NextResponse.json({ success: false, error: 'newDraftTime is required' }, { status: 400 });
        }

        // Convert datetime-local (Taiwan time) to ISO UTC
        const [datePart, timePart] = newDraftTime.split('T');
        if (!datePart || !timePart) {
            return NextResponse.json({ success: false, error: 'Invalid datetime format' }, { status: 400 });
        }
        const iso = `${datePart}T${timePart}:00+08:00`;
        const d = new Date(iso);
        if (isNaN(d.getTime())) {
            return NextResponse.json({ success: false, error: 'Invalid datetime' }, { status: 400 });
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
            return NextResponse.json({ success: false, error: updateError.message }, { status: 500 });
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
            message: 'Draft time updated successfully',
            newDraftTime: d.toISOString(),
        });
    } catch (err) {
        return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
}
