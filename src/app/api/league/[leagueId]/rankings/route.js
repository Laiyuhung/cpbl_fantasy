import { NextResponse } from 'next/server';
import { requireLeagueReadable } from '@/lib/server/auth'
import { loadRankings } from '@/lib/server/loaders/rankings';
import { friendlyError, ApiError } from '@/lib/shared/apiError'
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

        return NextResponse.json(await loadRankings(leagueId, timeWindow));
    } catch (error) {
        if (error instanceof ApiError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        console.error('Server error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
