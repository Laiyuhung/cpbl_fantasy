import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
// GET: Fetch starting pitchers for a date
export async function GET(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');

    if (!date) {
        return NextResponse.json({ success: false, error: '缺少日期' }, { status: 400 });
    }

    try {
        const { data, error } = await supabase
            .from('starting_pitcher')
            .select('id, date, team, player_id, created_at, player:player_id(player_id, name, team)')
            .eq('date', date)
            .order('team');

        if (error) throw error;

        return NextResponse.json({ success: true, data: data || [] });
    } catch (err) {
        console.error('Starting Pitcher GET Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}

// POST: Save starting pitcher for a team on a date (replaces existing)
export async function POST(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    try {
        const body = await request.json();
        const { date, pitchers } = body;
        // pitchers = [{ team: '...', player_id: '...' }, ...]

        if (!date || !pitchers || !Array.isArray(pitchers)) {
            return NextResponse.json({ success: false, error: '缺少日期或投手資料' }, { status: 400 });
        }

        // Filter out empty player IDs
        const validPitchers = pitchers.filter(p => p.player_id && p.team);

        // Get unique teams from the input to delete their existing entries
        const teams = [...new Set(validPitchers.map(p => p.team))];

        // Delete existing entries for these teams on this date
        if (teams.length > 0) {
            const { error: delError } = await supabase
                .from('starting_pitcher')
                .delete()
                .eq('date', date)
                .in('team', teams);

            if (delError) throw delError;
        }

        if (validPitchers.length > 0) {
            const rows = validPitchers.map(p => ({
                date,
                team: p.team,
                player_id: p.player_id
            }));

            const { error: insertError } = await supabase
                .from('starting_pitcher')
                .insert(rows);

            if (insertError) throw insertError;
        }

        return NextResponse.json({ success: true, inserted: validPitchers.length });
    } catch (err) {
        console.error('Starting Pitcher POST Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}

// DELETE: Delete pitcher for a team on a date
export async function DELETE(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    try {
        const body = await request.json();
        const { date, team } = body;

        if (!date || !team) {
            return NextResponse.json({ success: false, error: '缺少日期或球隊' }, { status: 400 });
        }

        const { error } = await supabase
            .from('starting_pitcher')
            .delete()
            .eq('date', date)
            .eq('team', team);

        if (error) throw error;

        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Starting Pitcher DELETE Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}
