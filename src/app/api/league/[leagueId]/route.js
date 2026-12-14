import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { getLeagueOverviewData } from '@/lib/server/getLeagueOverviewData';
import { requireLeagueRole, requireLeagueReadable } from '@/lib/server/auth';
import { withTiming } from '@/lib/server/handler'

async function handleGet(request, { params }) {
  try {
    const { leagueId } = await params;
    // 成員、網站管理員、公開聯盟、被邀請的人才能讀（#69）；原本沒有任何檢查
    const { errorResponse: readError } = await requireLeagueReadable(leagueId, { allowInvited: true, inviteCode: new URL(request.url).searchParams.get('code') || '' });
    if (readError) return readError;
    const payload = await getLeagueOverviewData(supabase, leagueId);

    return NextResponse.json(
      payload,
      {
        headers: {
          'Cache-Control': 'private, max-age=0, must-revalidate'
        }
      }
    );
  } catch (error) {
    console.error('Server error:', error);
    const statusCode = error.statusCode || 500;

    if (statusCode === 404) {
      return NextResponse.json(
        { success: false, error: '找不到這個聯盟' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: statusCode }
    );
  }
}

// DELETE: Delete entire league (Commissioner only)
export async function DELETE(request, { params }) {
  try {
    const { leagueId } = await params;

    if (!leagueId) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號' },
        { status: 400 }
      );
    }

    // 只有該聯盟的主委可以刪除整個聯盟
    const { errorResponse: roleError } = await requireLeagueRole(leagueId, ['Commissioner']);
    if (roleError) return roleError;

    // Check if league is finalized (record exists = finalized)
    const { data: finalizedStatus, error: finalizedError } = await supabase
      .from('league_finalized_status')
      .select('league_id')
      .eq('league_id', leagueId)
      .single();

    if (!finalizedError && finalizedStatus) {
      return NextResponse.json(
        { success: false, error: '聯盟已鎖定隊伍名單，無法刪除，請先解除鎖定' },
        { status: 403 }
      );
    }

    // Remove test_league linkage first to avoid FK constraint conflicts.
    const { error: testLeagueDeleteError } = await supabase
      .from('test_league')
      .delete()
      .eq('league_id', leagueId);

    if (testLeagueDeleteError) {
      console.error('Error deleting test_league row:', testLeagueDeleteError);
      return NextResponse.json(
        { success: false, error: '刪除測試聯盟關聯失敗' },
        { status: 500 }
      );
    }

    // Delete league_settings will cascade delete all related data
    const { error: deleteError } = await supabase
      .from('league_settings')
      .delete()
      .eq('league_id', leagueId);

    if (deleteError) {
      console.error('Error deleting league:', deleteError);
      return NextResponse.json(
        { success: false, error: '刪除聯盟失敗' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: '聯盟已刪除'
    });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}

export const GET = withTiming(handleGet)
