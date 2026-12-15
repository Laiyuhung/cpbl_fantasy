import { requireSelf, requireLeagueRole, getSessionUserId } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';

// DELETE: Remove a member from the league
export async function DELETE(request, { params }) {
  try {
    const { leagueId } = await params;
    const body = await request.json();
    const { manager_id } = body;

    if (!leagueId || !manager_id) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號或玩家編號' },
        { status: 400 }
      );
    }

    // 自己退出聯盟，或由主委／副主委移除其他成員；其餘情況一律拒絕
    const sessionUserId = await getSessionUserId();
    if (!sessionUserId) {
      return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 });
    }
    let actorRole = null;
    if (String(manager_id) !== sessionUserId) {
      const { errorResponse: roleError, role } = await requireLeagueRole(leagueId);
      if (roleError) return roleError;
      actorRole = role;
    }

    // Check if league is finalized (record exists = finalized)
    const { data: finalizedStatus, error: finalizedError } = await supabase
      .from('league_finalized_status')
      .select('league_id')
      .eq('league_id', leagueId)
      .single();

    if (!finalizedError && finalizedStatus) {
      return NextResponse.json(
        { success: false, error: '聯盟已鎖定隊伍名單，無法退出，請先請管理員解除鎖定' },
        { status: 403 }
      );
    }

    // Check if the member is the Commissioner
    const { data: member, error: memberError } = await supabase
      .from('league_members')
      .select('role')
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id)
      .single();

    if (memberError) {
      console.error('Error fetching member:', memberError);
      return NextResponse.json(
        { success: false, error: '找不到這位成員' },
        { status: 404 }
      );
    }

    // 副管理員不能移除另一位副管理員（只有管理員可以；自己退出不受限，#180）
    if (actorRole && member.role === 'Co-Commissioner' && actorRole !== 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '只有管理員可以移除共同管理員' },
        { status: 403 }
      );
    }

    // Prevent Commissioner from leaving (they should delete the entire league instead)
    if (member.role === 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '管理員不能退出聯盟，如要結束請刪除整個聯盟' },
        { status: 403 }
      );
    }

    // Delete the member：在「鎖定隊伍名單」與「加入聯盟」共用的聯盟鎖內，重新確認未鎖定、不是主委再刪除（#209）。
    // 上面的檢查只是為了先給友善的訊息；以資料庫函式為準。
    const { data: removed, error: deleteError } = await supabase.rpc('remove_league_member', {
      p_league_id: leagueId,
      p_manager_id: manager_id,
    });

    if (deleteError) {
      console.error('Error deleting member:', deleteError);
      return NextResponse.json(
        { success: false, error: '移除聯盟成員失敗' },
        { status: 500 }
      );
    }
    if (!removed?.ok) {
      return NextResponse.json(
        { success: false, error: removed?.error || '移除聯盟成員失敗' },
        { status: removed?.status || 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: '已退出聯盟'
    });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}

// PATCH: Update member's nickname
export async function PATCH(request, { params }) {
  try {
    const { leagueId } = await params;
    const body = await request.json();
    let { manager_id, nickname } = body;
    const { errorResponse: authError, userId: selfId } = await requireSelf(manager_id);
    if (authError) return authError;
    manager_id = selfId;

    if (!leagueId || !manager_id) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號或玩家編號' },
        { status: 400 }
      );
    }

    if (!nickname || nickname.trim() === '') {
      return NextResponse.json(
        { success: false, error: '暱稱不能空白' },
        { status: 400 }
      );
    }

    if (nickname.length > 50) {
      return NextResponse.json(
        { success: false, error: '暱稱不能超過 50 個字' },
        { status: 400 }
      );
    }

    // Check if the member exists in the league
    const { data: member, error: memberError } = await supabase
      .from('league_members')
      .select('nickname')
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id)
      .single();

    if (memberError || !member) {
      console.error('Error fetching member:', memberError);
      return NextResponse.json(
        { success: false, error: '這個聯盟裡沒有這位成員' },
        { status: 404 }
      );
    }

    // Update the nickname
    const { error: updateError } = await supabase
      .from('league_members')
      .update({ nickname: nickname.trim() })
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id);

    if (updateError) {
      console.error('Error updating nickname:', updateError);
      return NextResponse.json(
        { success: false, error: '更新暱稱失敗' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: '暱稱已更新',
      nickname: nickname.trim()
    });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}
