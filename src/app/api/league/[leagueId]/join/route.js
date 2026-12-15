import { requireSelf } from '@/lib/server/auth';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { isValidInviteCode } from '@/lib/server/inviteCode';
import { checkLeagueJoinable, checkSeatFor, loadReservedIds, insertLeagueMember, settleStaleJoinRequests } from '@/lib/server/leagueJoin';
import { isTestLeague } from '@/lib/server/testData';
import { normalizeLeagueSettings } from '@/lib/shared/leagueSettings';

// 加入聯盟有兩條路：
//   ① 邀請連結（帶 code）：邀請碼每天（台灣日期）換一組；碼正確就直接加入，不需要審核。
//   ② 公開加入（聯盟設為「公開聯盟」，從公開聯盟頁進來）：不需要邀請碼；
//      聯盟設定「公開加入需管理員審核」= Yes 時，只會送出申請，等管理員／共同管理員核准後才成為成員。
// ③ 管理員直接邀請（續開聯盟時邀請舊成員，league_invites）：有一筆待處理的邀請就等同拿到邀請碼，直接加入、不需審核；也可以婉拒（action: 'decline'）。
// 邀請碼錯誤或過期、而且這個聯盟不是公開聯盟、也沒有被邀請 → 不能加入。（公開聯盟拿到過期的碼，會當成公開加入處理。）
export async function POST(request, { params }) {
  try {
    const { leagueId } = await params;
    const body = await request.json();
    const { manager_id, code, action, expect_approval: expectApproval } = body;
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!leagueId || !manager_id) {
      return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
    }

    // 婉拒邀請
    if (action === 'decline') {
      const { data: declined, error: decErr } = await supabaseAdmin.from('league_invites')
        .update({ status: 'declined', decided_at: new Date().toISOString() })
        .eq('league_id', leagueId).eq('manager_id', manager_id).eq('status', 'pending').select('id');
      if (decErr) return NextResponse.json({ success: false, error: '婉拒失敗，請稍後再試' }, { status: 500 });
      if (!declined?.length) return NextResponse.json({ success: false, error: '沒有待處理的邀請' }, { status: 404 });
      return NextResponse.json({ success: true, declined: true });
    }

    const joinable = await checkLeagueJoinable(leagueId);
    if (joinable.error) return NextResponse.json({ success: false, error: joinable.error }, { status: joinable.status });
    const { settings, memberIds } = joinable;

    // 有待處理的邀請（資料表還沒建時當作沒有）
    const { data: invite } = await supabaseAdmin.from('league_invites')
      .select('id').eq('league_id', leagueId).eq('manager_id', manager_id).eq('status', 'pending').maybeSingle();
    const viaInvite = Boolean(invite) || isValidInviteCode(leagueId, typeof code === 'string' ? code.trim() : '');
    // 測試聯盟不開放公開加入，只能邀請（避免正式上線後有人誤闖）
    const isPublic = normalizeLeagueSettings(settings).isPublic && !(await isTestLeague(leagueId));
    if (!viaInvite && !isPublic) {
      const hadCode = typeof code === 'string' && code.trim() !== '';
      return NextResponse.json({ success: false,
        error: hadCode ? '這個邀請連結已經過期（邀請碼每天更新），請向聯盟管理員重新索取今天的邀請連結' : '這個聯盟不開放公開加入，需要邀請連結才能加入',
        code: hadCode ? 'INVITE_CODE_EXPIRED' : 'INVITE_CODE_REQUIRED',
      }, { status: 403 });
    }

    if (memberIds.includes(manager_id)) {
      return NextResponse.json({ success: false, error: '你已經是這個聯盟的成員了' }, { status: 400 });
    }
    // 畫面上顯示的是「申請加入」還是「加入」，要跟現在實際的審核設定一致；
    // 在他開著頁面期間管理員改了審核設定（或邀請被取消／過期），就不照舊動作，請他看清楚再按一次
    const needsApprovalNow = !viaInvite && normalizeLeagueSettings(settings).requiresJoinApproval;
    if (typeof expectApproval === 'boolean' && expectApproval !== needsApprovalNow) {
      return NextResponse.json({ success: false,
        error: needsApprovalNow
          ? '這個聯盟剛改成需要管理員審核，現在按下去會是「送出申請」而不是直接加入。請確認後再按一次「申請加入」。'
          : '這個聯盟已不需要審核，現在按下去會直接加入。請確認後再按一次「加入聯盟」。',
        code: 'APPROVAL_CHANGED',
        needs_approval: needsApprovalNow,
      }, { status: 409 });
    }
    // 席位 = 成員 + 邀請中的人（被邀請的人先占一個席位，不會被其他人擠掉）
    const seat = checkSeatFor(joinable, manager_id);
    if (!seat.ok) return NextResponse.json({ success: false, error: seat.error }, { status: seat.status });

    // 公開加入且聯盟要求審核 → 只送出申請
    if (needsApprovalNow) {
      const { data: existing } = await supabaseAdmin
        .from('league_join_requests').select('id').eq('league_id', leagueId).eq('manager_id', manager_id).eq('status', 'pending').maybeSingle();
      if (existing) {
        return NextResponse.json({ success: true, pending: true, message: '你已經送出申請，請等待管理員審核' });
      }
      const { error: reqError } = await supabaseAdmin
        .from('league_join_requests').insert({ league_id: leagueId, manager_id });
      if (reqError) {
        console.error('Join request error:', reqError);
        return NextResponse.json({ success: false, error: '送出申請失敗' }, { status: 500 });
      }
      return NextResponse.json({ success: true, pending: true, message: '申請已送出，等聯盟管理員審核通過後就會加入' });
    }

    const inserted = await insertLeagueMember(leagueId, manager_id);
    if (inserted.error) return NextResponse.json({ success: false, error: inserted.error }, { status: inserted.status });
    await settleStaleJoinRequests(leagueId, manager_id); // 之前如果有待審申請，這次直接加入後就算完成
    // 加入後，掛著的邀請就算已接受（會通知管理員）
    await supabaseAdmin.from('league_invites').update({ status: 'accepted', decided_at: new Date().toISOString() })
      .eq('league_id', leagueId).eq('manager_id', manager_id).eq('status', 'pending');
    return NextResponse.json({ success: true, message: '成功加入聯盟' });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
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
  const { data: invite } = await supabaseAdmin
    .from('league_invites').select('id, created_at').eq('league_id', leagueId).eq('manager_id', managerId).eq('status', 'pending').maybeSingle();
  // 別人的待處理邀請占掉的席位數（加入頁判斷名額用；被邀請的人自己的席位不算）
  const reserved = await loadReservedIds(leagueId);
  const reservedOthers = reserved.filter((id) => id !== managerId).length;
  // 這個人按下去會是「申請加入」還是直接「加入」：聯盟要求審核、而且他不是被邀請／沒帶有效邀請碼
  const { data: ls } = await supabaseAdmin.from('league_settings').select('public_join_requires_approval').eq('league_id', leagueId).maybeSingle();
  const code = (searchParams.get('code') || '').trim();
  const needsApproval = normalizeLeagueSettings(ls).requiresJoinApproval && !invite && !isValidInviteCode(leagueId, code);
  return NextResponse.json({ success: true, needs_approval: needsApproval, pending: Boolean(data), requested_at: data?.created_at || null, invited: Boolean(invite), invite_id: invite?.id || null, invited_at: invite?.created_at || null, reserved_others: reservedOthers });
}
