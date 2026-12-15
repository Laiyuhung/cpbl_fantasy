import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { friendlyError } from '@/lib/shared/apiError'
import { isUuid } from '@/lib/shared/queryInput'

async function requireLeagueTransferPermission(leagueId) {
  const userId = await getSessionUserId()

  if (!userId) {
    return { ok: false, response: NextResponse.json({ success: false, error: '沒有權限或尚未登入' }, { status: 401 }) };
  }

  const { data: memberRecord, error: memberError } = await supabaseAdmin
    .from('league_members')
    .select('manager_id, role')
    .eq('league_id', leagueId)
    .eq('manager_id', userId)
    .maybeSingle();

  if (memberError || !memberRecord) {
    return { ok: false, response: NextResponse.json({ success: false, error: '沒有權限' }, { status: 403 }) };
  }

  if (memberRecord.role !== 'Commissioner' && memberRecord.role !== 'Co-Commissioner') {
    return { ok: false, response: NextResponse.json({ success: false, error: '沒有權限' }, { status: 403 }) };
  }

  return { ok: true, userId, role: memberRecord.role };
}

function normalizeId(value) {
  return String(value ?? '').trim();
}

export async function GET(request, { params }) {
  try {
    const { leagueId } = await params;
    const auth = await requireLeagueTransferPermission(leagueId);
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(request.url);
    const oldManagerId = normalizeId(searchParams.get('old_manager_id'));
    const newManagerId = normalizeId(searchParams.get('new_manager_id'));

    if (!leagueId || !oldManagerId || !newManagerId) {
      return NextResponse.json(
        { success: false, error: '缺少 leagueId、old_manager_id 或 new_manager_id' },
        { status: 400 }
      );
    }

    if (oldManagerId === newManagerId) {
      return NextResponse.json(
        { success: false, error: '原玩家與新玩家不能是同一人' },
        { status: 400 }
      );
    }

    const [oldMemberRes, newManagerRes, existingNewMemberRes] = await Promise.all([
      supabaseAdmin
        .from('league_members')
        .select('manager_id, role, nickname, managers(name)')
        .eq('league_id', leagueId)
        .eq('manager_id', oldManagerId)
        .maybeSingle(),
      supabaseAdmin
        .from('managers')
        .select('manager_id, name')
        .eq('manager_id', newManagerId)
        .maybeSingle(),
      supabaseAdmin
        .from('league_members')
        .select('manager_id')
        .eq('league_id', leagueId)
        .eq('manager_id', newManagerId)
        .maybeSingle(),
    ]);

    if (oldMemberRes.error || !oldMemberRes.data) {
      return NextResponse.json(
        { success: false, error: '原玩家不是這個聯盟的成員' },
        { status: 404 }
      );
    }

    if (oldMemberRes.data.role === 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '管理員不能被移轉' },
        { status: 403 }
      );
    }

    // 副管理員的隊伍只有聯盟管理員（Commissioner）能移轉：副管理員不能把另一位副管理員的隊伍轉走（#175）
    if (oldMemberRes.data.role === 'Co-Commissioner' && auth.role !== 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '只有聯盟管理員可以移轉副管理員的隊伍' },
        { status: 403 }
      );
    }

    if (newManagerRes.error) {
      return NextResponse.json(
        { success: false, error: friendlyError(newManagerRes.error, undefined, true) },
        { status: 500 }
      );
    }

    if (!newManagerRes.data) {
      return NextResponse.json(
        { success: false, error: '找不到新玩家' },
        { status: 404 }
      );
    }

    if (existingNewMemberRes.data) {
      return NextResponse.json(
        { success: false, error: '新玩家已經是這個聯盟的成員' },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      league_id: leagueId,
      old_manager_id: oldManagerId,
      new_manager_id: newManagerId,
      old_manager_name: oldMemberRes.data.managers?.name || oldMemberRes.data.nickname || oldManagerId,
      old_member_role: oldMemberRes.data.role,
      new_manager_name: newManagerRes.data.name || newManagerId,
    });
  } catch (error) {
    console.error('[transfer-manager][preview] Error:', error);
    return NextResponse.json(
      { success: false, error: friendlyError(error, '預覽失敗', true) },
      { status: 500 }
    );
  }
}

export async function POST(request, { params }) {
  try {
    const { leagueId } = await params;
    const auth = await requireLeagueTransferPermission(leagueId);
    if (!auth.ok) return auth.response;

    const body = await request.json();

    const oldManagerId = normalizeId(body?.old_manager_id ?? body?.old_player_id ?? body?.source_manager_id);
    const newManagerId = normalizeId(body?.new_manager_id ?? body?.new_player_id ?? body?.target_manager_id);

    if (!leagueId || !oldManagerId || !newManagerId) {
      return NextResponse.json(
        { success: false, error: '缺少 leagueId、old_manager_id 或 new_manager_id' },
        { status: 400 }
      );
    }

    if (oldManagerId === newManagerId) {
      return NextResponse.json(
        { success: false, error: '原玩家與新玩家不能是同一人' },
        { status: 400 }
      );
    }

    // 權限規則（副管理員不能轉副管理員的隊伍）要先看舊經理人的角色；其餘檢查與所有寫入都在資料庫函式的同一個交易內
    const { data: oldMember, error: oldMemberError } = await supabaseAdmin
      .from('league_members')
      .select('role')
      .eq('league_id', leagueId)
      .eq('manager_id', oldManagerId)
      .maybeSingle();

    if (oldMemberError) throw oldMemberError;
    if (!oldMember) {
      return NextResponse.json({ success: false, error: '原玩家不是這個聯盟的成員' }, { status: 404 });
    }
    if (oldMember.role === 'Commissioner') {
      return NextResponse.json({ success: false, error: '管理員不能被移轉' }, { status: 403 });
    }
    // 副管理員的隊伍只有聯盟管理員（Commissioner）能移轉：副管理員不能把另一位副管理員的隊伍轉走（#175）
    if (oldMember.role === 'Co-Commissioner' && auth.role !== 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '只有聯盟管理員可以移轉副管理員的隊伍' },
        { status: 403 }
      );
    }

    if (!isUuid(leagueId) || !isUuid(oldManagerId) || !isUuid(newManagerId)) {
      return NextResponse.json({ success: false, error: '找不到新玩家' }, { status: 404 });
    }

    const { data: result, error: rpcError } = await supabaseAdmin.rpc('transfer_league_manager', {
      p_league_id: leagueId,
      p_old_manager_id: oldManagerId,
      p_new_manager_id: newManagerId,
    });
    if (rpcError) throw rpcError;
    if (!result?.ok) {
      return NextResponse.json(
        {
          success: false,
          error: result?.error || '移轉失敗',
          ...(result?.conflictedTables ? { conflictedTables: result.conflictedTables } : {}),
        },
        { status: result?.status || 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: '玩家移轉完成',
      league_id: leagueId,
      old_manager_id: oldManagerId,
      new_manager_id: newManagerId,
      updated_tables: result.updated_tables,
    });
  } catch (error) {
    console.error('[transfer-manager] Error:', error);
    return NextResponse.json(
      {
        success: false,
        error: friendlyError(error, '移轉失敗', true),
      },
      { status: 500 }
    );
  }
}