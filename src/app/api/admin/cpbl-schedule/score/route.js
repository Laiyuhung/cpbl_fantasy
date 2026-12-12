import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
export async function PUT(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    try {
        const body = await request.json();
        const { uuid, away_team_score, home_team_score } = body;

        if (!uuid) {
            return NextResponse.json({ success: false, error: '缺少 uuid' }, { status: 400 });
        }

        const updates = {};
        if (away_team_score !== undefined) {
            updates.away_team_score = away_team_score;
        }
        if (home_team_score !== undefined) {
            updates.home_team_score = home_team_score;
        }

        if (Object.keys(updates).length === 0) {
            return NextResponse.json({ success: false, error: '沒有提供比分' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin.from('cpbl_schedule').update(updates).eq('uuid', uuid).select();

        if (error) {
            console.error('[CPBL Schedule Score API] Update Error:', error);
            return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 });
        }

        if (!data || data.length === 0) {
            return NextResponse.json({ success: false, error: '找不到這場比賽' }, { status: 404 });
        }

        return NextResponse.json({ success: true, data: data[0] });

    } catch (error) {
        console.error('[CPBL Schedule Score API] Server Error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
