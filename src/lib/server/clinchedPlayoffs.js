import 'server-only'
import { computeClinched, matchupUnit, playoffSpots } from '@/lib/shared/clinchPlayoffs'

// 只有例行賽進行中（in season）與季後賽期間（playoffs）才標示；選秀前、已結束的聯盟不標。
const SHOWN_STATUSES = new Set(['in season', 'playoffs'])

/**
 * 回傳已確定晉級季後賽的 manager_id 集合（只看結算戰績）。
 * standings：v_league_standings 的列。league／status 已經查過的話傳進來省下查詢。
 */
export async function getClinchedManagerIds(supabase, leagueId, { standings, league = null, status = null } = {}) {
  try {
    if (!standings || standings.length === 0) return new Set()

    const [settings, st] = await Promise.all([
      league ? { data: league } : supabase.from('league_settings').select('playoffs, scoring_type, batter_stat_categories, pitcher_stat_categories').eq('league_id', leagueId).maybeSingle(),
      status ? { data: { status } } : supabase.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle(),
    ])
    const s = settings.data
    if (!s || !SHOWN_STATUSES.has(st.data?.status)) return new Set()

    const spots = playoffSpots(s.playoffs)
    if (!spots || spots >= standings.length) return new Set()

    const { data: matchups, error } = await supabase
      .from('league_matchups')
      .select('manager_id_a, manager_id_b, winner_manager_id, is_tie, score_a, score_b, tie_categories_count')
      .eq('league_id', leagueId)
      .eq('week_type', 'regular_season')
    if (error || !matchups) return new Set()

    // 設定裡沒有類別清單時，用任一場對戰的類別總數（比分＋和局類別）當單位
    const fallbackCategories = matchups.reduce((m, r) => Math.max(m, (Number(r.score_a) || 0) + (Number(r.score_b) || 0) + (Number(r.tie_categories_count) || 0)), 0)
    const unit = matchupUnit({ scoringType: s.scoring_type, batterCategories: s.batter_stat_categories, pitcherCategories: s.pitcher_stat_categories, fallbackCategories })
    return computeClinched({ standings, matchups, spots, unit })
  } catch (e) {
    console.error('[clinchedPlayoffs]', e)
    return new Set() // 算不出來就不標示，不影響戰績表
  }
}
