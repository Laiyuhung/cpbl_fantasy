import { NextResponse } from 'next/server';
import { getRankedList } from '@/lib/playerRanks';

// 聯盟球員排行榜（依聯盟設定的計分項目，把各項 Z 分數加總）。
// 計算與快取都在 src/lib/playerRanks.js（伺服器記憶體快取 2 分鐘，資料分頁抓取、失敗自動重試）。
export async function GET(request, { params }) {
    try {
        const { leagueId } = await params;
        const { searchParams } = new URL(request.url);
        const timeWindow = searchParams.get('time_window') || '2025 Season'; // Fallback

        if (!leagueId) {
            return NextResponse.json({ error: 'League ID required' }, { status: 400 });
        }

        const rankings = await getRankedList(leagueId, timeWindow);
        return NextResponse.json({ success: true, rankings });
    } catch (error) {
        if (error?.status === 404) {
            return NextResponse.json({ error: 'Settings not found' }, { status: 404 });
        }
        console.error('Server error:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
