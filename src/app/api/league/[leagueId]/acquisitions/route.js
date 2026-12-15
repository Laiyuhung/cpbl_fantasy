import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import { loadAcquisitionSummary } from '@/lib/server/loaders/acquisitions'
import { withTiming } from '@/lib/server/handler'
import { ApiError } from '@/lib/shared/apiError'

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);

    try {
        return NextResponse.json(await loadAcquisitionSummary(leagueId, searchParams.get('manager_id')), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        if (error instanceof ApiError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        console.error('Error fetching acquisitions:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
