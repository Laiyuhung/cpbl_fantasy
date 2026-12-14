import { NextResponse } from 'next/server';
import { loadStartingStatus } from '@/lib/server/loaders/startingStatus';
import { getTaiwanDateString } from '@/lib/shared/taiwanDate';
import { friendlyError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'

async function handleGet(request) {
  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || getTaiwanDateString();

    const status = await loadStartingStatus(date);

    return NextResponse.json({
      success: true,
      date,
      ...status,
    });
  } catch (err) {
    console.error('Starting status GET error:', err);
    return NextResponse.json(
      { success: false, error: friendlyError(err, '讀取先發狀態失敗') },
      { status: 500 }
    );
  }
}

export const GET = withTiming(handleGet)
