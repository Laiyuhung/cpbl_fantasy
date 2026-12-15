import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { isIsoDate } from '@/lib/shared/queryInput'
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
        if (!isIsoDate(date)) {
            return NextResponse.json({ success: false, error: '日期格式必須是 YYYY-MM-DD' }, { status: 400 });
        }

        // Filter out empty player IDs
        const validPitchers = pitchers.filter(p => p.player_id && p.team);

        // #264：刪除與插入在同一個資料庫交易（replace_starting_pitchers，同一天同時只有一個寫入者）
        const rows = validPitchers.map(p => ({ team: p.team, player_id: p.player_id }));
        if (rows.length > 0) {
            const { data: res, error: rpcError } = await supabase.rpc('replace_starting_pitchers', { p_date: date, p_rows: rows });
            if (rpcError) throw rpcError;
            if (!res?.ok) {
                return NextResponse.json({ success: false, error: res?.error || '儲存失敗' }, { status: res?.status || 500 });
            }
            return NextResponse.json({ success: true, inserted: res.inserted });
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
