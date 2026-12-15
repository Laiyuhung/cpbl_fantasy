import { NextResponse } from 'next/server';
import { requireLeagueReadable } from '@/lib/server/auth'
import { getRankedList, RANK_TIME_WINDOWS } from '@/lib/server/playerRanks';
import { friendlyError } from '@/lib/shared/apiError'
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season';

// 聯盟球員排行榜（依聯盟設定的計分項目，把各項 Z 分數加總）。
// 計算與快取都在 src/lib/server/playerRanks.js（伺服器記憶體快取 2 分鐘，資料分頁抓取、失敗自動重試）。
export async function GET(request, { params }) {
    try {
        const { leagueId } = await params;
        const { errorResponse: readError } = await requireLeagueReadable(leagueId);
        if (readError) return readError;
        const { searchParams } = new URL(request.url);
        const timeWindow = searchParams.get('time_window') || DEFAULT_TIME_WINDOW;

        if (!RANK_TIME_WINDOWS.includes(timeWindow)) {
            return NextResponse.json({ success: false, error: 'time_window 不在支援的範圍內' }, { status: 400 });
        }

        if (!leagueId) {
            return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
        }

        const rankings = await getRankedList(leagueId, timeWindow);
        return NextResponse.json({ success: true, rankings });
    } catch (error) {
        if (error?.status === 404) {
            return NextResponse.json({ success: false, error: '找不到設定' }, { status: 404 });
        }
        console.error('Server error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
