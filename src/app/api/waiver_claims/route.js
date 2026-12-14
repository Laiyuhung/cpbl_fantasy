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
    const { league_id, manager_id, player_id, drop_player_id, off_waiver } = body;
    const { errorResponse: authError } = await requireSelfInLeague(manager_id, league_id);
    if (authError) return authError;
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
    if (isWaiverClosed(ownRow?.off_waiver) || isWaiverClosed(off_waiver)) {
      return NextResponse.json({ success: false, error: WAIVER_CLOSED_TEXT }, { status: 400 });
    }

    let offWaiverDate = null;
    if (off_waiver) {
      // 確保只存日期 (YYYY-MM-DD)，忽略時間
      offWaiverDate = new Date(off_waiver).toISOString().split('T')[0];
    }

    // 取得目前該 manager 在該 off_waiver 日期的最大 priority
    // 如果 off_waiver 為 null (照理說 waiver claims 應該都有 off_waiver)，則只看 null? 
    // 假設前端傳來的 off_waiver 格式正確

    let query = supabase
      .from('waiver_claims')
      .select('personal_priority')
      .eq('league_id', league_id)
      .eq('manager_id', manager_id);

    if (offWaiverDate) {
      // 查詢同一天的 priority
      query = query.eq('off_waiver', offWaiverDate);
    } else {
      query = query.is('off_waiver', null);
    }

    const { data: existingClaims, error: fetchError } = await query;

    if (fetchError) {
      return NextResponse.json({ success: false, error: friendlyError(fetchError) }, { status: 500 });
    }

    let nextPriority = 1;
    if (existingClaims && existingClaims.length > 0) {
      const maxPriority = Math.max(...existingClaims.map(c => c.personal_priority || 0));
      nextPriority = maxPriority + 1;
    }

    // 寫入 waiver_claims
    const { data, error } = await supabase
      .from('waiver_claims')
      .insert([
        {
          league_id,
          manager_id,
          player_id,
          drop_player_id: drop_player_id || null,
          off_waiver: offWaiverDate || null,
          personal_priority: nextPriority
        },
      ])
      .select();

    if (error) {
      if (error.message.includes('uniq_manager_claim_active')) {
        return NextResponse.json({ success: false, error: '你已經對這位球員送出過 Waiver 申請了。' }, { status: 400 });
      }
      if (error.message.includes('idx_waiver_claims_pending_unique')) {
        return NextResponse.json({ success: false, error: '你已經對這位球員送出過完全相同的 Waiver 申請。請更換要 Drop 的球員，或先取消現有的待處理 Waiver 申請。' }, { status: 400 });
      }
      return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
    return NextResponse.json({ success: true, data: data[0] });
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
  }
}
