import { NextResponse } from 'next/server';
import { loadPlayerStats } from '@/lib/server/loaders/playerStats';
import { ApiError } from '@/lib/shared/apiError';

export async function GET(request, { params }) {
  try {
    const { playerId } = await params;
    const { searchParams } = new URL(request.url);
    return NextResponse.json(await loadPlayerStats(playerId, { type: searchParams.get('type'), leagueId: searchParams.get('league_id') }));
  } catch (err) {
    if (err instanceof ApiError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    console.error('Unexpected error:', err);
    return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
  }
}
