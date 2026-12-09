import { NextResponse } from 'next/server';
import supabase from '@/lib/supabaseServer';

import { requireSiteAdmin } from '@/lib/auth'
import { friendlyError } from '@/lib/apiError'
// GET: Fetch starting lineups for a date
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
            .from('starting_lineup')
            .select('id, date, team, batting_no, player_id, player:player_id(player_id, name, team)')
            .eq('date', date)
            .order('team')
            .order('batting_no', { ascending: true });

        if (error) throw error;

        return NextResponse.json({ success: true, data: data || [] });
    } catch (err) {
        console.error('Starting Lineup GET Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}

// POST: Save lineup for a team on a date (replaces existing)
export async function POST(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    try {
        const body = await request.json();
        const { date, team, lineup } = body;
        // lineup = [{ batting_no: 1, player_id: '...' }, ...]

        if (!date || !team || !lineup || !Array.isArray(lineup)) {
            return NextResponse.json({ success: false, error: '缺少日期、球隊或先發名單' }, { status: 400 });
        }

        // Delete existing entries for this date + team
        const { error: delError } = await supabase
            .from('starting_lineup')
            .delete()
            .eq('date', date)
            .eq('team', team);

        if (delError) throw delError;

        // Filter out empty player IDs
        const validLineup = lineup.filter(l => l.player_id);

        if (validLineup.length > 0) {
            const rows = validLineup.map(l => ({
                date,
                team,
                batting_no: l.batting_no,
                player_id: l.player_id
            }));

            const { error: insertError } = await supabase
                .from('starting_lineup')
                .insert(rows);

            if (insertError) throw insertError;
        }

        return NextResponse.json({ success: true, inserted: validLineup.length });
    } catch (err) {
        console.error('Starting Lineup POST Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}

// DELETE: Delete lineup for a team on a date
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
            .from('starting_lineup')
            .delete()
            .eq('date', date)
            .eq('team', team);

        if (error) throw error;

        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Starting Lineup DELETE Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}
