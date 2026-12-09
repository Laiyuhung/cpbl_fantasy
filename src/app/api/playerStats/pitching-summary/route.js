import { NextResponse } from 'next/server';
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights, calculateFantasyPoints } from '@/lib/fantasyPoints';
import { getSummaryRows, getLeagueScoring } from '@/lib/statsSummary';
import { friendlyError } from '@/lib/apiError'

// 投手統計彙總（v_pitching_summary）。整張表與聯盟設定都有伺服器端快取，見 src/lib/statsSummary.js。
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const timeWindow = searchParams.get('time_window') || '2027 Season';
    const leagueId = searchParams.get('league_id');

    let stats = await getSummaryRows('v_pitching_summary', timeWindow);

    if (leagueId) {
      const { settings: leagueSettings, weightRows } = await getLeagueScoring(leagueId);

      if (leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE) {
        const categoryWeights = buildCategoryWeights(weightRows);
        const categories = Array.isArray(leagueSettings.pitcher_stat_categories)
          ? leagueSettings.pitcher_stat_categories
          : [];

        stats = stats.map((row) => ({
          ...row,
          fp: calculateFantasyPoints(row, categories, categoryWeights.pitcher),
        }));
      }
    }

    return NextResponse.json({
      success: true,
      stats
    });
  } catch (err) {
    console.error('Unexpected error:', err);
    return NextResponse.json(
      { success: false, error: friendlyError(err, '發生未預期的錯誤') },
      { status: 500 }
    );
  }
}
