import supabase from '@/lib/server/supabaseAdmin';
import { getSessionUserId } from '@/lib/server/auth';
import { NextResponse } from 'next/server';

export async function PATCH(request, { params }) {
  try {
    const { leagueId } = await params;
    const { is_finalized } = await request.json();

    // Get current user
    const currentUserId = await getSessionUserId();
    if (!currentUserId) {
      return NextResponse.json(
        { success: false, error: '請先登入' },
        { status: 401 }
      );
    }

    // Check if user is Commissioner or Co-Commissioner
    const { data: member, error: memberError } = await supabase
      .from('league_members')
      .select('role')
      .eq('league_id', leagueId)
      .eq('manager_id', currentUserId)
      .single();

    if (memberError || !member) {
      return NextResponse.json(
        { success: false, error: '你不是這個聯盟的成員' },
        { status: 403 }
      );
    }

    if (member.role !== 'Commissioner' && member.role !== 'Co-Commissioner') {
      return NextResponse.json(
        { success: false, error: '只有聯盟的管理員或共同管理員可以鎖定或解除鎖定隊伍' },
        { status: 403 }
      );
    }

    // Check if league is in pre-draft status
    const { data: leagueStatusData, error: leagueStatusError } = await supabase
      .from('league_statuses')
      .select('status')
      .eq('league_id', leagueId)
      .single();

    if (leagueStatusError || !leagueStatusData) {
      return NextResponse.json(
        { success: false, error: '無法確認聯盟狀態，請稍後再試' },
        { status: 500 }
      );
    }

    if (leagueStatusData.status !== 'pre-draft') {
      return NextResponse.json(
        { success: false, error: '只有選秀前（pre-draft）才能鎖定或解除鎖定隊伍' },
        { status: 400 }
      );
    }

    if (is_finalized) {
      // 確認偶數人數、寫入鎖定紀錄由資料庫函式在同一個交易完成，並和「加入／退出聯盟」共用同一把聯盟鎖，
      // 鎖定的同時有人加入或退出不會變成「已鎖定、人數是奇數」（#209）。
      const { data: result, error: rpcError } = await supabase.rpc('finalize_league_teams', {
        p_league_id: leagueId,
        p_manager_id: currentUserId,
      });
      if (rpcError) {
        console.error('Error finalizing league teams:', rpcError);
        return NextResponse.json(
          { success: false, error: '鎖定隊伍失敗，請稍後再試' },
          { status: 500 }
        );
      }
      if (!result?.ok) {
        return NextResponse.json(
          { success: false, error: result?.error || '鎖定隊伍失敗，請稍後再試' },
          { status: result?.status || 500 }
        );
      }
      // 已經鎖定過了（例如重複按、或另一個視窗已經鎖定）→ 目標狀態已達成，當作成功
      if (result.alreadyFinalized) {
        return NextResponse.json({ success: true, alreadyFinalized: true, message: '隊伍已經是鎖定狀態' });
      }

      return NextResponse.json({
        success: true,
        data: result.record,
        message: '隊伍已鎖定'
      });
    } else {
      // Unlock: Delete the record
      const { error: deleteError } = await supabase
        .from('league_finalized_status')
        .delete()
        .eq('league_id', leagueId);

      if (deleteError) {
        console.error('Error deleting finalized status:', deleteError);
        return NextResponse.json(
          { success: false, error: '解除鎖定失敗，請稍後再試' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: '隊伍已解除鎖定'
      });
    }
  } catch (error) {
    console.error('Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: '發生未預期的錯誤' },
      { status: 500 }
    );
  }
}
