import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { majorGamesOn, rowBelongsTo, isMissingColumn } from '@/lib/server/lineupGames'
// GET: Fetch starting lineups for a date。?game_no=N 只回那一場的（雙重賽分開）；回傳也附當天的比賽清單 games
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
        const q = (cols) => supabase.from('starting_lineup').select(cols).eq('date', date).order('team').order('batting_no', { ascending: true });
        let { data, error } = await q('id, date, team, batting_no, player_id, game_no, source, player:player_id(player_id, name, team)');
        if (isMissingColumn(error)) ({ data, error } = await q('id, date, team, batting_no, player_id, player:player_id(player_id, name, team)')); // 20270101 還沒執行
        if (error) throw error;

        const games = await majorGamesOn(supabase, date);
        const gameNo = searchParams.get('game_no') ? Number(searchParams.get('game_no')) : null;
        const rows = gameNo ? (data || []).filter(r => rowBelongsTo(r, gameNo, games)) : (data || []);
        return NextResponse.json({ success: true, data: rows, games });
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
        const gameNo = body.game_no === undefined || body.game_no === null || body.game_no === '' ? null : Number(body.game_no);
        if (gameNo !== null && !Number.isInteger(gameNo)) {
            return NextResponse.json({ success: false, error: '場次格式不正確' }, { status: 400 });
        }
        // lineup = [{ batting_no: 1, player_id: '...' }, ...]

        if (!date || !team || !lineup || !Array.isArray(lineup)) {
            return NextResponse.json({ success: false, error: '缺少日期、球隊或先發名單' }, { status: 400 });
        }

        // 刪掉這一場這一隊原本的登錄（有帶場次時只動這一場，雙重賽的另一場不受影響；沒帶場次維持舊行為：整天這隊）
        const games = gameNo !== null ? await majorGamesOn(supabase, date) : [];
        const sel = await supabase.from('starting_lineup').select('id, team, game_no').eq('date', date).eq('team', team);
        let existing = sel.data;
        if (isMissingColumn(sel.error)) existing = (await supabase.from('starting_lineup').select('id, team').eq('date', date).eq('team', team)).data;
        else if (sel.error) throw sel.error;
        const mine = (existing || []).filter(r => gameNo === null || rowBelongsTo(r, gameNo, games));
        if (mine.length > 0) {
            const { error: delError } = await supabase.from('starting_lineup').delete().in('id', mine.map(r => r.id));
            if (delError) throw delError;
        }

        // Filter out empty player IDs
        const validLineup = lineup.filter(l => l.player_id);

        if (validLineup.length > 0) {
            const rows = validLineup.map(l => ({
                date,
                team,
                batting_no: l.batting_no,
                player_id: l.player_id,
                game_no: gameNo,
                source: 'manual'
            }));

            let { error: insertError } = await supabase.from('starting_lineup').insert(rows);
            if (isMissingColumn(insertError)) ({ error: insertError } = await supabase.from('starting_lineup').insert(rows.map(({ game_no, source, ...rest }) => rest))); // 20270101 還沒執行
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
        const gameNo = body.game_no === undefined || body.game_no === null || body.game_no === '' ? null : Number(body.game_no);

        if (!date || !team) {
            return NextResponse.json({ success: false, error: '缺少日期或球隊' }, { status: 400 });
        }
        if (gameNo !== null && !Number.isInteger(gameNo)) {
            return NextResponse.json({ success: false, error: '場次格式不正確' }, { status: 400 });
        }

        const games = gameNo !== null ? await majorGamesOn(supabase, date) : [];
        const sel = await supabase.from('starting_lineup').select('id, team, game_no').eq('date', date).eq('team', team);
        let existing = sel.data;
        if (isMissingColumn(sel.error)) existing = (await supabase.from('starting_lineup').select('id, team').eq('date', date).eq('team', team)).data;
        else if (sel.error) throw sel.error;
        const mine = (existing || []).filter(r => gameNo === null || rowBelongsTo(r, gameNo, games));
        if (mine.length > 0) {
            const { error } = await supabase.from('starting_lineup').delete().in('id', mine.map(r => r.id));
            if (error) throw error;
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Starting Lineup DELETE Error:', err);
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 });
    }
}
