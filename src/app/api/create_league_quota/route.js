import { requireSelf } from '@/lib/auth';
import { getQuotaBalance, getQuotaHistory } from '@/lib/leagueQuota';
import { NextResponse } from 'next/server';

// 查詢目前登入玩家的「建立聯盟額度」。額度記在 league_quota_ledger 帳本裡。
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('user_id') || searchParams.get('manager_id');
    const { errorResponse: authError } = await requireSelf(userId);
    if (authError) return authError;

    if (!userId) {
      return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
    }

    const { balance, error } = await getQuotaBalance(userId);
    if (error) {
      console.error('[create_league_quota] 查詢額度失敗:', error.message);
      return NextResponse.json({ error: 'Failed to fetch quota', details: error.message }, { status: 500 });
    }

    // 需要明細時加 ?history=1
    const history = searchParams.get('history') ? (await getQuotaHistory(userId)).history : undefined;

    return NextResponse.json({ success: true, quota: Math.max(balance, 0), history });
  } catch (error) {
    return NextResponse.json({ error: 'Unexpected error occurred', details: error.message }, { status: 500 });
  }
}
