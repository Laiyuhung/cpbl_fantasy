import { requireSelf, requireSelfInLeague } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';
import { checkEliminatedStatus } from '@/lib/server/checkEliminated';
import { isWaiverClosed, WAIVER_CLOSED_TEXT } from '@/lib/shared/waiver';
import { friendlyError } from '@/lib/shared/apiError'

// POST /api/waiver_claims
export async function POST(request) {
  try {
    const body = await request.json();
    let { league_id, manager_id, player_id, drop_player_id, off_waiver } = body;
    const { errorResponse: authError, userId: selfId } = await requireSelfInLeague(manager_id, league_id);
    if (authError) return authError;
    manager_id = selfId;
    if (!league_id || !manager_id || !player_id) {
      return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
    }

    // Check if manager is eliminated
    const { isEliminated, reason } = await checkEliminatedStatus(league_id, manager_id);
    if (isEliminated) {
      return NextResponse.json({ success: false, error: reason || '這支隊伍已被淘汰' }, { status: 403 });
    }

    // 要丟掉的球員必須是申請人自己的球員（不信任前端傳來的 drop_player_id）
    if (drop_player_id) {
      if (typeof drop_player_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(drop_player_id)) {
        return NextResponse.json({ success: false, error: '球員ID格式錯誤' }, { status: 400 });
      }
      const { data: dropRow, error: dropError } = await supabase
        .from('league_player_ownership')
        .select('player_id')
        .eq('league_id', league_id)
        .eq('player_id', drop_player_id)
        .eq('manager_id', manager_id)
        .maybeSingle();
      if (dropError) {
        return NextResponse.json({ success: false, error: friendlyError(dropError) }, { status: 500 });
      }
      if (!dropRow) {
        return NextResponse.json({ success: false, error: '要丟掉的球員不是你隊上的球員' }, { status: 400 });
      }
    }

    // 解凍日已經是台灣時間今天（或更早）就不能再申請：以資料庫裡球員目前的解凍日為準，不信任前端傳來的值
    const { data: ownRow } = await supabase
      .from('league_player_ownership')
      .select('status, off_waiver, manager_id')
      .eq('league_id', league_id)
      .eq('player_id', player_id)
      .maybeSingle();
    // 只有「Waiver 中」的球員（有列、沒有擁有者）才能申請
    if (ownRow?.manager_id) {
      return NextResponse.json({ success: false, error: '這位球員已被其他玩家擁有，不能申請 Waiver' }, { status: 409 });
    }
    if (!ownRow) {
      return NextResponse.json({ success: false, error: '這位球員已經是自由球員（FA），請直接 Add，不用申請 Waiver' }, { status: 409 });
    }
    if (isWaiverClosed(ownRow?.off_waiver)) {
      return NextResponse.json({ success: false, error: WAIVER_CLOSED_TEXT }, { status: 400 });
    }

    // 申請寫入的解凍日以資料庫為準（#203）：請求裡的 off_waiver 只用來比對，函式發現與資料庫不同會回 409 請使用者重新整理。
    // 不能把它直接寫進去：送一個比真正解凍日更晚的日期，就能把球員凍結到自己挑的日子再獨得。
    let offWaiverDate = null;
    if (off_waiver) {
      const d = new Date(off_waiver);
      if (Number.isNaN(d.getTime())) {
        return NextResponse.json({ success: false, error: '解凍日格式錯誤' }, { status: 400 });
      }
      offWaiverDate = d.toISOString().split('T')[0]; // 只留日期 (YYYY-MM-DD)
    }

    // 優先序（同一位經理人、同一個解凍日的最大值 +1）與寫入由資料庫函式 add_waiver_claim 在同一個交易完成，
    // 對該經理人上鎖，兩個同時送出不會拿到相同順序（#111）。
    const { data: result, error: rpcError } = await supabase.rpc('add_waiver_claim', {
      p_league_id: league_id,
      p_manager_id: manager_id,
      p_player_id: player_id,
      p_drop_player_id: drop_player_id || null,
      p_off_waiver: offWaiverDate || null,
    });
    if (rpcError) {
      return NextResponse.json({ success: false, error: friendlyError(rpcError) }, { status: 500 });
    }
    if (!result?.ok) {
      return NextResponse.json({ success: false, error: result?.error || '送出申請失敗' }, { status: result?.status || 500 });
    }
    return NextResponse.json({ success: true, data: result.claim });
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
  }
}
