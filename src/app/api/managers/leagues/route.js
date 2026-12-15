import { requireSelf } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { getManagerLeagues } from '@/lib/server/getManagerLeagues';

export async function POST(request) {
  try {
    let { user_id } = await request.json();
    const { errorResponse: authError, userId: selfId } = await requireSelf(user_id);
    if (authError) return authError;
    user_id = selfId;

    if (!user_id) {
      return NextResponse.json(
        { success: false, error: '缺少使用者編號' },
        { status: 400 }
      );
    }

    const enrichedLeagues = await getManagerLeagues(supabase, user_id);

    return NextResponse.json({ success: true, leagues: enrichedLeagues });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}
