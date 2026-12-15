import 'server-only'
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights } from '@/lib/shared/fantasyPoints'

// 「聯盟的計分設定」讀取：scoring_type、打者／投手計分類別，是 Fantasy Points 計分再讀各項權重。
// 這些球員成績 API 讀不到設定或權重時不報錯（當成沒有 fp），行為與原本各份複本相同。
// 需要快取的統計彙總請用 statsSummary.getLeagueScoring。

/** 權重表 { batter: {項目: 權重}, pitcher: {...} }；讀取失敗回空表。權重一律轉成數字（不是數字就當 1）。 */
export async function loadCategoryWeights(supabase, leagueId) {
  const { data } = await supabase
    .from('league_stat_category_weights')
    .select('category_type, category_name, weight')
    .eq('league_id', leagueId)
  return buildCategoryWeights(data)
}

/**
 * 回傳 { scoringType, isFantasyPoints, batterCategories, pitcherCategories, categoryWeights }。
 * leagueId 沒給或讀不到設定：scoringType 為 ''、類別為 []、權重為空表。
 */
export async function loadLeagueScoring(supabase, leagueId) {
  const out = { scoringType: '', isFantasyPoints: false, batterCategories: [], pitcherCategories: [], categoryWeights: { batter: {}, pitcher: {} } }
  if (!leagueId) return out
  const { data: settings } = await supabase
    .from('league_settings')
    .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
    .eq('league_id', leagueId)
    .single()
  out.scoringType = settings?.scoring_type || ''
  out.batterCategories = Array.isArray(settings?.batter_stat_categories) ? settings.batter_stat_categories : []
  out.pitcherCategories = Array.isArray(settings?.pitcher_stat_categories) ? settings.pitcher_stat_categories : []
  out.isFantasyPoints = out.scoringType === FANTASY_POINTS_SCORING_TYPE
  if (out.isFantasyPoints) out.categoryWeights = await loadCategoryWeights(supabase, leagueId)
  return out
}
