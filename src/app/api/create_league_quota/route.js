import { requireSelf } from '@/lib/server/auth';
import { getQuotaBalance, getQuotaHistory } from '@/lib/server/leagueQuota';
import { NextResponse } from 'next/server';

// 查詢目前登入玩家的「建立聯盟額度」。額度記在 league_quota_ledger 帳本裡。
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    let userId = searchParams.get('user_id') || searchParams.get('manager_id');
    const { errorResponse: authError, userId: selfId } = await requireSelf(userId);
    if (authError) return authError;
    userId = selfId;

    if (!userId) {
      return NextResponse.json({ success: false, error: '缺少使用者編號' }, { status: 400 });
    }

    const { balance, error } = await getQuotaBalance(userId);
    if (error) {
      console.error('[create_league_quota] 查詢額度失敗:', error.message);
      return NextResponse.json({ success: false, error: '讀取額度失敗' }, { status: 500 });
    }

    // 需要明細時加 ?history=1
    const history = searchParams.get('history') ? (await getQuotaHistory(userId)).history : undefined;

    return NextResponse.json({ success: true, quota: Math.max(balance, 0), history });
  } catch (error) {
    return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
  }
}
