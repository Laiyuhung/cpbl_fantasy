import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import { getTeamRankings } from '@/lib/server/playerRanks';
import { DRAFT_STAT_WINDOW } from '@/lib/shared/draftConfig';
import { RANK_TIME_WINDOWS } from '@/lib/shared/season';

// 玩家（隊伍）排名：每位玩家已選球員的各項 Z 分數加總，與其他玩家比較。算法見 src/lib/server/playerRanks.js。
const ALLOWED_WINDOWS = new Set(RANK_TIME_WINDOWS.filter((w) => w.includes('Season') || w.includes('Spring Training')));

export async function GET(request, { params }) {
    try {
        const { leagueId } = await params;
        const { errorResponse } = await requireLeagueMember(leagueId);
        if (errorResponse) return errorResponse;

        const { searchParams } = new URL(request.url);
        const timeWindow = searchParams.get('time_window') || DRAFT_STAT_WINDOW;
        if (!ALLOWED_WINDOWS.has(timeWindow)) {
            return NextResponse.json({ success: false, error: '不支援的數據區間' }, { status: 400 });
        }

        const result = await getTeamRankings(leagueId, timeWindow);
        return NextResponse.json({ success: true, ...result });
    } catch (error) {
        if (error?.status === 404) return NextResponse.json({ success: false, error: '找不到聯盟設定' }, { status: 404 });
        console.error('Team rankings error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤，請稍後再試' }, { status: 500 });
    }
}
