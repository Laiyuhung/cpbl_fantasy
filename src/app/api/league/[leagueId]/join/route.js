import { requireSelf } from '@/lib/auth';
import supabaseAdmin from '@/lib/supabaseAdmin';
import { NextResponse } from 'next/server';
import { isValidInviteCode } from '@/lib/inviteCode';
import { checkLeagueJoinable, insertLeagueMember, settleStaleJoinRequests } from '@/lib/leagueJoin';

// 加入聯盟有兩條路：
//   ① 邀請連結（帶 code）：邀請碼每天（台灣日期）換一組；碼正確就直接加入，不需要審核。
//   ② 公開加入（聯盟設為「公開聯盟」，從公開聯盟頁進來）：不需要邀請碼；
//      聯盟設定「公開加入需管理員審核」= Yes 時，只會送出申請，等管理員／共同管理員核准後才成為成員。
// 邀請碼錯誤或過期、而且這個聯盟不是公開聯盟 → 不能加入。（公開聯盟拿到過期的碼，會當成公開加入處理。）
export async function POST(request, { params }) {
  try {
    const { leagueId } = await params;
    const body = await request.json();
    const { manager_id, code } = body;
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!leagueId || !manager_id) {
      return NextResponse.json({ error: '缺少聯盟編號或玩家編號' }, { status: 400 });
    }

    const joinable = await checkLeagueJoinable(leagueId);
    if (joinable.error) return NextResponse.json({ error: joinable.error }, { status: joinable.status });
    const { settings, memberIds } = joinable;

    const viaInvite = isValidInviteCode(leagueId, typeof code === 'string' ? code.trim() : '');
    const isPublic = settings.make_league_publicly_viewable === 'Yes';
    if (!viaInvite && !isPublic) {
      const hadCode = typeof code === 'string' && code.trim() !== '';
      return NextResponse.json({
        error: hadCode ? '這個邀請連結已經過期（邀請碼每天更新），請向聯盟管理員重新索取今天的邀請連結' : '這個聯盟不開放公開加入，需要邀請連結才能加入',
        code: hadCode ? 'INVITE_CODE_EXPIRED' : 'INVITE_CODE_REQUIRED',
      }, { status: 403 });
    }

    if (memberIds.includes(manager_id)) {
      return NextResponse.json({ error: '你已經是這個聯盟的成員了' }, { status: 400 });
    }
    if (memberIds.length >= settings.max_teams) {
      return NextResponse.json({ error: '聯盟名額已滿' }, { status: 400 });
    }

    // 公開加入且聯盟要求審核 → 只送出申請
    if (!viaInvite && settings.public_join_requires_approval === 'Yes') {
      const { data: existing } = await supabaseAdmin
        .from('league_join_requests').select('id').eq('league_id', leagueId).eq('manager_id', manager_id).eq('status', 'pending').maybeSingle();
      if (existing) {
        return NextResponse.json({ success: true, pending: true, message: '你已經送出申請，請等待管理員審核' });
      }
      const { error: reqError } = await supabaseAdmin
        .from('league_join_requests').insert({ league_id: leagueId, manager_id });
      if (reqError) {
        console.error('Join request error:', reqError);
        return NextResponse.json({ error: '送出申請失敗', details: reqError.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, pending: true, message: '申請已送出，等聯盟管理員審核通過後就會加入' });
    }

    const inserted = await insertLeagueMember(leagueId, manager_id);
    if (inserted.error) return NextResponse.json({ error: inserted.error, details: inserted.details }, { status: inserted.status });
    await settleStaleJoinRequests(leagueId, manager_id); // 之前如果有待審申請，這次直接加入後就算完成
    return NextResponse.json({ success: true, message: '成功加入聯盟' });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json({ error: '伺服器發生錯誤', details: error.message }, { status: 500 });
  }
}

// 我在這個聯盟有沒有待審核的加入申請（加入頁顯示「等待審核中」用）
export async function GET(request, { params }) {
  const { leagueId } = await params;
  const { searchParams } = new URL(request.url);
  const managerId = searchParams.get('manager_id');
  const { errorResponse: authError } = await requireSelf(managerId);
  if (authError) return authError;
  await settleStaleJoinRequests(leagueId, managerId);
  const { data } = await supabaseAdmin
    .from('league_join_requests').select('id, created_at').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle();
  return NextResponse.json({ success: true, pending: Boolean(data), requested_at: data?.created_at || null });
}
