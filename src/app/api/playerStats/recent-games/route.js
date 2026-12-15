import { NextResponse } from 'next/server';
import { loadRecentGames } from '@/lib/server/loaders/recentGames';
import { ApiError } from '@/lib/shared/apiError';

export async function GET(request) {
    const { searchParams } = new URL(request.url);
    try {
        return NextResponse.json(await loadRecentGames({
            playerId: searchParams.get('player_id'),
            rawTeam: searchParams.get('team'),
            type: searchParams.get('type'), // 'pitcher' or 'batter'
            leagueId: searchParams.get('league_id'),
        }));
    } catch (error) {
        if (error instanceof ApiError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        console.error('[Recent Games API] Server Error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
