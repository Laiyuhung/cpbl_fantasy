import { requireSelfInLeague } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import { friendlyError } from '@/lib/shared/apiError'
import { processAddDrop } from '@/lib/server/rosterTransactions'

// 加人（可附帶丟人）。實際的驗證與寫入在 rosterTransactions.js（ownership POST 共用同一份）。
export async function POST(request, { params }) {
    const { leagueId } = await params;

    try {
        const body = await request.json();

        // Frontend sends 'targetSlot'
        let { managerId, addPlayerId, dropPlayerId, targetSlot: requestedSlot } = body;
        const { errorResponse: authError, userId: selfId } = await requireSelfInLeague(managerId, leagueId);
        if (authError) return authError;
        managerId = selfId;

        return await processAddDrop({ leagueId, managerId, addPlayerId, dropPlayerId, requestedSlot });
    } catch (error) {
        console.error('Transaction Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
