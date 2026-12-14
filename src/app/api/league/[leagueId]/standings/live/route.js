import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin';

export async function GET(request, { params }) {
  try {
    const { leagueId } = await params;
    // 必須是這個聯盟的成員（或網站管理員）；原本只檢查「有登入」，任何登入的人都能讀別人聯盟的資料（#70）
    const { userId, errorResponse: memberError } = await requireLeagueMember(leagueId)
    if (memberError) return memberError

    // Fetch live standings from v_live_league_standings materialized view
    const { data: liveStandings, error: standingsError } = await supabaseAdmin
      .from('v_live_league_standings')
      .select('*')
      .eq('league_id', leagueId)
      .order('rank', { ascending: true });

    if (standingsError) {
      console.error('Error fetching live standings:', standingsError);
      return NextResponse.json({ 
        success: false, 
        error: '讀取即時排名失敗',
      }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      standings: liveStandings || [],
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Unexpected error in live standings endpoint:', error);
    return NextResponse.json({
      success: false,
      error: '發生未預期的錯誤',
    }, { status: 500 });
  }
}
