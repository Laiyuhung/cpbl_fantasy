import 'server-only'
// 球員詳細視窗「持有區間」：持有區間來自資料庫函式 player_ownership_periods，
// 每個區間內的數據在這裡用 batting_stats / pitching_stats 依日期彙總（欄位名稱與「近期比賽」一致）。
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { ratio as sharedRatio } from '@/lib/shared/derivedStats';
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights, calculateFantasyPoints } from '@/lib/shared/fantasyPoints';

const ratio = (num, den, digits) => (digits === 3 && !(den > 0) && !(num > 0) ? '-' : sharedRatio(num, den, { decimals: digits, text: true }));
const rate3 = (num, den) => (den > 0 ? (num / den).toFixed(3) : '-');

function sumBatting(games) {
  const t = { gp: 0, ab: 0, h: 0, r: 0, rbi: 0, hr: 0, sb: 0, bb: 0, k: 0, cs: 0, d: 0, t3: 0, e: 0, sf: 0, sh: 0, hbp: 0, gidp: 0, ibb: 0, cyc: 0 };
  for (const g of games) {
    const h = g.hits ?? 0, d = g.doubles ?? 0, t3 = g.triples ?? 0, hr = g.home_runs ?? 0;
    t.gp += 1;
    t.ab += g.at_bats ?? 0; t.h += h; t.r += g.runs ?? 0; t.rbi += g.rbis ?? 0; t.hr += hr;
    t.sb += g.stolen_bases ?? 0; t.bb += g.walks ?? 0; t.k += g.strikeouts ?? 0; t.cs += g.caught_stealing ?? 0;
    t.d += d; t.t3 += t3; t.e += g.errors ?? 0; t.sf += g.sacrifice_flies ?? 0; t.sh += g.sacrifice_bunts ?? 0;
    t.hbp += g.hbp ?? 0; t.gidp += g.double_plays ?? 0; t.ibb += g.ibb ?? 0;
    if (h - d - t3 - hr >= 1 && d >= 1 && t3 >= 1 && hr >= 1) t.cyc += 1;
  }
  const singles = t.h - t.d - t.t3 - t.hr;
  const tb = singles + t.d * 2 + t.t3 * 3 + t.hr * 4;
  const obpDen = t.ab + t.bb + t.hbp + t.sf;
  const obp = obpDen > 0 ? (t.h + t.bb + t.hbp) / obpDen : null;
  const slg = t.ab > 0 ? tb / t.ab : null;
  return {
    GP: t.gp, AB: t.ab, H: t.h, R: t.r, RBI: t.rbi, HR: t.hr, SB: t.sb, BB: t.bb, K: t.k, CS: t.cs,
    '1B': singles, '2B': t.d, '3B': t.t3, CYC: t.cyc, XBH: t.d + t.t3 + t.hr, TB: tb,
    PA: t.ab + t.bb + t.hbp + t.sf + t.sh, E: t.e, SF: t.sf, SH: t.sh, HBP: t.hbp, GIDP: t.gidp, IBB: t.ibb,
    AVG: rate3(t.h, t.ab),
    OBP: obp === null ? '-' : obp.toFixed(3),
    SLG: slg === null ? '-' : slg.toFixed(3),
    OPS: obp === null || slg === null ? '-' : (obp + slg).toFixed(3),
  };
}

const outsOf = (ip) => {
  const v = parseFloat(ip) || 0;
  return Math.floor(v) * 3 + Math.round((v * 10) % 10);
};
const ipText = (outs) => `${Math.floor(outs / 3)}.${outs % 3}`;

function sumPitching(games) {
  const t = { app: 0, gs: 0, rapp: 0, outs: 0, h: 0, r: 0, er: 0, bb: 0, k: 0, hr: 0, hbp: 0, ibb: 0, wp: 0, bk: 0, tbf: 0, pc: 0, w: 0, l: 0, rw: 0, rl: 0, sv: 0, hld: 0, qs: 0, pg: 0, sho: 0, nh: 0, cg: 0 };
  for (const g of games) {
    const outs = outsOf(g.innings_pitched);
    const starter = Boolean(g.position && g.position.includes('SP'));
    const rec = g.record;
    const w = rec === 'W' || rec === '勝' ? 1 : 0;
    const l = rec === 'L' || rec === '敗' ? 1 : 0;
    const sv = rec === 'SV' || rec === 'S' || rec === '救援' ? 1 : 0;
    const hld = rec === 'HLD' || rec === 'H' || rec === '中繼' ? 1 : 0;
    const er = g.earned_runs || 0, ra = g.runs_allowed || 0, ha = g.hits_allowed || 0, bb = g.walks || 0, hbp = g.hbp || 0;
    t.app += 1; t.gs += starter ? 1 : 0; t.rapp += starter ? 0 : 1; t.outs += outs;
    t.h += ha; t.r += ra; t.er += er; t.bb += bb; t.k += g.strikeouts || 0; t.hr += g.home_runs_allowed || 0;
    t.hbp += hbp; t.ibb += g.ibb || 0; t.wp += g.wild_pitches || 0; t.bk += g.balks || 0;
    t.tbf += g.batters_faced || 0; t.pc += g.pitches_thrown || 0;
    t.w += w; t.l += l; t.rw += w && !starter ? 1 : 0; t.rl += l && !starter ? 1 : 0; t.sv += sv; t.hld += hld;
    t.qs += starter && outs >= 18 && er <= 3 ? 1 : 0;
    const cg = g.complete_game === 1;
    t.cg += g.complete_game || 0;
    t.sho += cg && ra === 0 ? 1 : 0;
    t.nh += cg && ha === 0 ? 1 : 0;
    t.pg += cg && ha === 0 && bb === 0 && hbp === 0 ? 1 : 0;
  }
  const inn = t.outs / 3;
  return {
    IP: ipText(t.outs), APP: t.app, GS: t.gs, RAPP: t.rapp, OUT: t.outs,
    H: t.h, R: t.r, ER: t.er, BB: t.bb, K: t.k, HR: t.hr, HBP: t.hbp, IBB: t.ibb, WP: t.wp, BK: t.bk, TBF: t.tbf, PC: t.pc,
    ERA: ratio(t.er * 9, inn, 2), WHIP: ratio(t.bb + t.h, inn, 2),
    'K/9': ratio(t.k * 9, inn, 2), 'BB/9': ratio(t.bb * 9, inn, 2), 'H/9': ratio(t.h * 9, inn, 2),
    'K/BB': t.bb > 0 ? (t.k / t.bb).toFixed(2) : (t.k > 0 ? 'INF' : '0.00'),
    OBPA: t.tbf > 0 ? ((t.h + t.bb + t.hbp) / t.tbf).toFixed(3) : '-',
    'WIN%': t.w + t.l > 0 ? (t.w / (t.w + t.l)).toFixed(3) : '-',
    W: t.w, L: t.l, RW: t.rw, RL: t.rl, SV: t.sv, HLD: t.hld, 'SV+HLD': t.sv + t.hld,
    QS: t.qs, PG: t.pg, SHO: t.sho, NH: t.nh, CG: t.cg,
  };
}

/**
 * 回傳 { season_start, season_end, periods:[{ manager_id, nickname, owned, start, end, games, stats }] }
 * stats 的 key 是數據縮寫（AB、H、ERA…）；沒出賽的區間 games = 0（前端顯示「-」）。
 */
export async function getOwnershipPeriods(leagueId, playerId, isPitcher) {
  const { data, error } = await supabaseAdmin.rpc('player_ownership_periods', { p_league: leagueId, p_player: playerId });
  if (error) throw new Error(error.message);
  const periods = Array.isArray(data?.periods) ? data.periods : [];
  if (periods.length === 0) return { season_start: data?.season_start || null, season_end: data?.season_end || null, periods: [] };

  const table = isPitcher ? 'pitching_stats' : 'batting_stats';
  const columns = isPitcher
    ? 'game_date, innings_pitched, batters_faced, pitches_thrown, hits_allowed, home_runs_allowed, walks, ibb, hbp, strikeouts, wild_pitches, balks, runs_allowed, earned_runs, record, position, complete_game'
    : 'game_date, at_bats, hits, rbis, runs, home_runs, stolen_bases, walks, strikeouts, double_plays, sacrifice_flies, hbp, caught_stealing, doubles, triples, errors, sacrifice_bunts, ibb';
  const { data: rows, error: rowsError } = await supabaseAdmin
    .from(table)
    .select(columns)
    .eq('player_id', playerId)
    .eq('is_major', true)
    .gte('game_date', data.season_start)
    .lte('game_date', data.season_end)
    .order('game_date', { ascending: true });
  if (rowsError) throw new Error(rowsError.message);

  // 富邦計分（Fantasy Points）聯盟：每個區間再算一個 FP
  let fp = null;
  const { data: settings } = await supabaseAdmin
    .from('league_settings')
    .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
    .eq('league_id', leagueId)
    .single();
  if (settings?.scoring_type === FANTASY_POINTS_SCORING_TYPE) {
    const { data: weightRows } = await supabaseAdmin
      .from('league_stat_category_weights')
      .select('category_type, category_name, weight')
      .eq('league_id', leagueId);
    const weights = buildCategoryWeights(weightRows);
    fp = isPitcher
      ? { categories: settings.pitcher_stat_categories || [], weights: weights.pitcher }
      : { categories: settings.batter_stat_categories || [], weights: weights.batter };
  }

  const out = periods.map((p) => {
    const games = (rows || []).filter((g) => g.game_date >= p.start && g.game_date <= p.end);
    const stats = isPitcher ? sumPitching(games) : sumBatting(games);
    if (fp && games.length > 0) stats.FP = calculateFantasyPoints(stats, fp.categories, fp.weights);
    return { ...p, games: games.length, stats };
  });
  return { season_start: data.season_start, season_end: data.season_end, periods: out };
}
