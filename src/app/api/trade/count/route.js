import { requireSelf } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const league_id = searchParams.get('league_id');
        const manager_id = searchParams.get('manager_id');
        const { errorResponse: authError } = await requireSelf(manager_id);
        if (authError) return authError;

        if (!league_id || !manager_id) {
            return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
        }

        // Count pending trades where user is initiator OR recipient
        const { count, error } = await supabase
            .from('pending_trade')
            .select('*', { count: 'exact', head: true })
            .eq('league_id', league_id)
            .in('status', ['pending', 'accepted'])
            .or(`initiator_manager_id.eq.${manager_id},recipient_manager_id.eq.${manager_id}`);

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
        }

        return NextResponse.json({ success: true, count: count || 0 });
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
    }
}
