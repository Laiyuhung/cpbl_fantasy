import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/server/auth'

// PATCH: Update member's role
export async function PATCH(request, { params }) {
  try {
    const { leagueId } = await params;
    const body = await request.json();
    const { manager_id, role } = body;

    // Get current user from cookies
    const currentUserId = await getSessionUserId()

    if (!currentUserId) {
      return NextResponse.json(
        { success: false, error: '尚未登入，請先登入' },
        { status: 401 }
      );
    }

    if (!leagueId || !manager_id) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號或玩家編號' },
        { status: 400 }
      );
    }

    if (!role || !['member', 'Co-Commissioner', 'Commissioner'].includes(role)) {
      return NextResponse.json(
        { success: false, error: '無效的角色，必須是 member、Co-Commissioner 或 Commissioner' },
        { status: 400 }
      );
    }

    // Convert role to database format: 'Commissioner', 'Co-Commissioner', 'member'
    const dbRole = role; // Already in correct format

    // Check if the current user is Commissioner or Co-Commissioner
    const { data: currentMember, error: currentMemberError } = await supabase
      .from('league_members')
      .select('role')
      .eq('league_id', leagueId)
      .eq('manager_id', currentUserId)
      .single();

    if (currentMemberError || !currentMember) {
      console.error('Error fetching current member:', currentMemberError);
      return NextResponse.json(
        { success: false, error: '你不是這個聯盟的成員' },
        { status: 403 }
      );
    }

    // Only Commissioner and Co-Commissioner can update roles
    if (currentMember.role !== 'Commissioner' && currentMember.role !== 'Co-Commissioner') {
      return NextResponse.json(
        { success: false, error: '只有管理員和共同管理員可以管理權限' },
        { status: 403 }
      );
    }

    // Prevent users from modifying their own role
    if (currentUserId === manager_id) {
      return NextResponse.json(
        { success: false, error: '不能修改自己的角色' },
        { status: 403 }
      );
    }

    // Check if the target member exists in the league
    const { data: targetMember, error: targetMemberError } = await supabase
      .from('league_members')
      .select('role')
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id)
      .single();

    if (targetMemberError || !targetMember) {
      console.error('Error fetching target member:', targetMemberError);
      return NextResponse.json(
        { success: false, error: '這個聯盟裡沒有你要操作的成員' },
        { status: 404 }
      );
    }

    // Prevent changing the Commissioner's role
    if (targetMember.role === 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '不能變更管理員的角色' },
        { status: 403 }
      );
    }

    // 副管理員之間不能互相調整：只有管理員（Commissioner）能動副管理員（#180）
    if (targetMember.role === 'Co-Commissioner' && currentMember.role !== 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '只有管理員可以調整共同管理員的角色' },
        { status: 403 }
      );
    }

    // Prevent setting role to Commissioner (only one Commissioner per league)
    if (role === 'Commissioner') {
      return NextResponse.json(
        { success: false, error: '無法指定為管理員：每個聯盟只能有一位管理員' },
        { status: 403 }
      );
    }

    // Update the role
    const { error: updateError } = await supabase
      .from('league_members')
      .update({ role: dbRole })
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id);

    if (updateError) {
      console.error('Error updating role:', updateError);
      return NextResponse.json(
        { success: false, error: '更新角色失敗' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: '角色已更新',
      role: role
    });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}
