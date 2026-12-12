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
      // Finalize: Check member count and insert record
      const { data: members, error: countError } = await supabase
        .from('league_members')
        .select('manager_id')
        .eq('league_id', leagueId);

      if (countError) {
        return NextResponse.json(
          { success: false, error: '無法確認成員人數，請稍後再試' },
          { status: 500 }
        );
      }

      if (members.length % 2 !== 0) {
        return NextResponse.json(
          { success: false, error: `成員人數需要是偶數才能鎖定隊伍（目前 ${members.length} 位）` },
          { status: 400 }
        );
      }

      // Insert record (existence = finalized)
      const { data: statusRecord, error: statusError } = await supabase
        .from('league_finalized_status')
        .insert({
          league_id: leagueId,
          updated_by: currentUserId
        })
        .select()
        .single();

      // 23505：這個聯盟已經鎖定過了（例如重複按、或另一個視窗已經鎖定）→ 目標狀態已達成，當作成功
      if (statusError?.code === '23505') {
        return NextResponse.json({ success: true, alreadyFinalized: true, message: '隊伍已經是鎖定狀態' });
      }

      if (statusError) {
        console.error('Error inserting finalized status:', statusError);
        return NextResponse.json(
          { success: false, error: '鎖定隊伍失敗，請稍後再試' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        data: statusRecord,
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
