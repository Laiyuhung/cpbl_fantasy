// 對戰頁「官網數據」模式：在前端把「今天的官網數據」併進已載入的本週數據，並重算比分。純函式、不打 API。
//
// 為什麼這樣做：本週數據（v_weekly_manager_stats／v_weekly_league_*）已經包含「今天已登錄的成績」，
//   所以只加「今天的官網數據 − 今天已登錄的成績」（差額），不會重複計入；
//   前端只處理今天這一天（今天的先發球員 × 今天的官網資料），不需要重算整週所有比賽。
// 範圍與限制：
//   · 只套用在「今天落在這一週」的對戰；已結束的週次不動（那一週的結果以登錄數據定案）。
//   · 某球員今天沒有官網資料就維持原本的登錄數據（不會被扣掉）。
//   · 本週 CYC（完全打擊）不重算（極少見，維持原值）。
//   · 比分重算規則與資料庫 update_matchup_scores 相同：每項目勝 +1、平手不計分；FP 聯盟為「數值 × 權重」加總。
import { calculateFantasyPoints } from '@/lib/shared/fantasyPoints';
import { era, whip, per9 } from '@/lib/shared/derivedStats';

const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const round = (v, d) => Number(v.toFixed(d));
const outsOf = (ip) => {
    const v = num(ip);
    return Math.floor(v) * 3 + Math.round((v - Math.floor(v)) * 10);
};

// ── 單場資料列 → 計數項目（和 v_weekly_league_batting_stats／pitching_stats 的定義一致）──
export function batCounts(row) {
    const h = num(row.hits), d = num(row.doubles), t = num(row.triples), hr = num(row.home_runs);
    const ab = num(row.at_bats), bb = num(row.walks), hbp = num(row.hbp), sf = num(row.sacrifice_flies), sh = num(row.sacrifice_bunts);
    return {
        gp: 1, pa: ab + bb + hbp + sf + sh, ab, r: num(row.runs), h, '1b': h - d - t - hr, '2b': d, '3b': t, hr,
        xbh: d + t + hr, tb: h + d + 2 * t + 3 * hr, rbi: num(row.rbis), bb, ibb: num(row.ibb), hbp, k: num(row.strikeouts),
        sb: num(row.stolen_bases), cs: num(row.caught_stealing), sh, sf, gidp: num(row.double_plays), errors: num(row.errors),
    };
}

export function pitCounts(row) {
    const outs = outsOf(row.innings_pitched);
    const ip = num(row.innings_pitched);
    const pos = row.position, rec = row.record;
    const cg = num(row.complete_game), ra = num(row.runs_allowed), ha = num(row.hits_allowed), bb = num(row.walks), hbp = num(row.hbp);
    const sv = rec === 'SV' || rec === 'S' ? 1 : 0;
    const hld = rec === 'HLD' || rec === 'H' ? 1 : 0;
    return {
        app: 1, gs: pos === 'SP' ? 1 : 0, rapp: pos === 'RP' ? 1 : 0, outs, tbf: num(row.batters_faced), pc: num(row.pitches_thrown),
        w: rec === 'W' ? 1 : 0, l: rec === 'L' ? 1 : 0, sv, hld, 'sv+hld': sv + hld,
        rw: pos === 'RP' && rec === 'W' ? 1 : 0, rl: pos === 'RP' && rec === 'L' ? 1 : 0,
        h: ha, hr: num(row.home_runs_allowed), k: num(row.strikeouts), bb, ibb: num(row.ibb), hbp, ra, er: num(row.earned_runs),
        qs: pos === 'SP' && ip >= 6 && num(row.earned_runs) <= 3 ? 1 : 0,
        cg, sho: cg === 1 && ra === 0 ? 1 : 0, pg: cg === 1 && ha === 0 && bb === 0 && hbp === 0 && num(row.errors) === 0 ? 1 : 0, nh: cg === 1 && ha === 0 ? 1 : 0,
    };
}

const addInto = (target, counts, sign = 1) => {
    for (const [k, v] of Object.entries(counts)) target[k] = (target[k] || 0) + sign * v;
    return target;
};

// ── 今天的差額：官網 − 已登錄（只算今天先發的球員，且那位球員今天有官網資料）──
/** @returns {{ players: Map<string, {kind:'batter'|'pitcher', manager_id, player_id, player_name, player_team, counts}>, managers: Map<string, {bat:object, pit:object}> }} */
export function buildTodayDelta(today) {
    const players = new Map();
    const managers = new Map();
    const group = (rows) => {
        const m = new Map();
        for (const r of rows || []) { if (!m.has(r.player_id)) m.set(r.player_id, []); m.get(r.player_id).push(r); }
        return m;
    };
    const kinds = [
        { kind: 'batter', roster: today?.roster?.batter, box: group(today?.box?.batting), rec: group(today?.recorded?.batting), counts: batCounts, slot: 'bat' },
        { kind: 'pitcher', roster: today?.roster?.pitcher, box: group(today?.box?.pitching), rec: group(today?.recorded?.pitching), counts: pitCounts, slot: 'pit' },
    ];
    for (const { kind, roster, box, rec, counts, slot } of kinds) {
        for (const r of roster || []) {
            const boxRows = box.get(r.player_id);
            if (!boxRows || boxRows.length === 0) continue; // 今天沒有官網資料：維持登錄數據
            const delta = {};
            boxRows.forEach((row) => addInto(delta, counts(row)));
            (rec.get(r.player_id) || []).forEach((row) => addInto(delta, counts(row), -1));
            players.set(`${kind}|${r.manager_id}|${r.player_id}`, { kind, manager_id: r.manager_id, player_id: r.player_id, player_name: r.player_name, player_team: r.player_team, counts: delta });
            if (!managers.has(r.manager_id)) managers.set(r.manager_id, { bat: {}, pit: {} });
            addInto(managers.get(r.manager_id)[slot], delta);
        }
    }
    return { players, managers };
}

// ── 重算比率類項目 ──
function derivedBatting(t) {
    const ab = num(t.ab), h = num(t.h), bb = num(t.bb), hbp = num(t.hbp), sf = num(t.sf), tb = num(t.tb);
    const den = ab + bb + hbp + sf;
    const avg = ab ? h / ab : 0;
    const obp = den ? (h + bb + hbp) / den : 0;
    const slg = ab ? tb / ab : 0;
    return { avg: round(avg, 3), obp: round(obp, 3), slg: round(slg, 3), ops: ab ? round(obp + slg, 3) : 0 };
}

const ZERO_IF_NO_IP = { noDenominator: 'zero' }; // 沒有局數時比率一律 0（不是 INF）
function derivedPitching(t) {
    const outs = num(t.outs), er = num(t.er), bb = num(t.bb), h = num(t.h), k = num(t.k), w = num(t.w), l = num(t.l), tbf = num(t.tbf), hbp = num(t.hbp);
    return {
        ip: Math.floor(outs / 3) + (outs % 3) / 10,
        era: era(er, outs, ZERO_IF_NO_IP),
        whip: whip(bb, h, outs, ZERO_IF_NO_IP),
        'k/9': per9(k, outs, ZERO_IF_NO_IP),
        'bb/9': per9(bb, outs, ZERO_IF_NO_IP),
        'h/9': per9(h, outs, ZERO_IF_NO_IP),
        'k/bb': bb === 0 ? round(k, 2) : round(k / bb, 2),
        'win%': w + l ? round(w / (w + l), 3) : 0,
        obpa: tbf ? round((h + bb + hbp) / tbf, 3) : 0,
    };
}

const BAT_KEYS = ['gp', 'pa', 'ab', 'r', 'h', '1b', '2b', '3b', 'hr', 'xbh', 'tb', 'rbi', 'bb', 'ibb', 'hbp', 'k', 'sb', 'cs', 'sh', 'sf', 'gidp'];
const PIT_KEYS = ['app', 'gs', 'rapp', 'outs', 'tbf', 'pc', 'w', 'l', 'sv', 'hld', 'rw', 'rl', 'h', 'hr', 'k', 'bb', 'ibb', 'hbp', 'ra', 'er', 'qs', 'cg', 'sho', 'pg', 'nh'];

/** 對戰卡片的經理人數據（manager_stats：b_xxx／p_xxx，比率欄位為字串）加上今天的差額。 */
export function applyToManagerStats(stats, md) {
    if (!md) return stats;
    const out = { ...stats };
    const b = (k, d) => { out[`b_${k}`] = num(out[`b_${k}`]) + d; };
    const p = (k, d) => { out[`p_${k}`] = num(out[`p_${k}`]) + d; };
    BAT_KEYS.forEach((k) => b(k, num(md.bat[k])));
    b('e', num(md.bat.errors));
    PIT_KEYS.forEach((k) => p(k, num(md.pit[k])));
    p('svhld', num(md.pit['sv+hld']));

    const bd = derivedBatting({ ab: out.b_ab, h: out.b_h, bb: out.b_bb, hbp: out.b_hbp, sf: out.b_sf, tb: out.b_tb });
    out.b_avg = bd.avg.toFixed(3); out.b_obp = bd.obp.toFixed(3); out.b_slg = bd.slg.toFixed(3); out.b_ops = bd.ops.toFixed(3);

    const pd = derivedPitching({ outs: out.p_outs, er: out.p_er, bb: out.p_bb, h: out.p_h, k: out.p_k, w: out.p_w, l: out.p_l, tbf: out.p_tbf, hbp: out.p_hbp });
    out.p_ip = pd.ip.toFixed(1);
    out.p_era = pd.era.toFixed(2); out.p_whip = pd.whip.toFixed(2);
    out['p_k/9'] = pd['k/9'].toFixed(2); out['p_bb/9'] = pd['bb/9'].toFixed(2); out['p_h/9'] = pd['h/9'].toFixed(2);
    // K/BB：BB=0 且 K>0 以 null 表示 INF（和 /matchups/stats 一致）
    out['p_k/bb'] = num(out.p_bb) === 0 ? (num(out.p_k) > 0 ? null : '0.00') : pd['k/bb'].toFixed(2);
    out['p_win%'] = pd['win%'].toFixed(3); out.p_obpa = pd.obpa.toFixed(3);
    return out;
}

// ── 比分：和 update_matchup_scores 同規則 ──
const LOWER_IS_BETTER = new Set(['p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa', 'b_k', 'b_cs', 'b_gidp', 'b_e']);
const abbrOf = (cat) => (/\(([^)]+)\)\s*$/.exec(String(cat)) || [])[1] || String(cat);

export function batterColumn(cat) {
    return `b_${abbrOf(cat).toLowerCase().replace(/[+ ]/g, '')}`;
}
export function pitcherColumn(cat) {
    const a = abbrOf(cat).toLowerCase().replace(/[+/ ]/g, '');
    if (a === 'ip') return 'p_ip';
    if (a === 'out') return 'p_outs';
    if (a === 'kbb') return 'p_k/bb';
    if (a === 'k9') return 'p_k/9';
    if (a === 'bb9') return 'p_bb/9';
    if (a === 'h9') return 'p_h/9';
    return `p_${a}`;
}

function pitcherValue(col, stats, isFp) {
    const outs = num(stats.p_outs);
    if (col === 'p_ip') return outs / 3;
    if (col === 'p_outs') return outs;
    if (isFp) return num(stats[col]);
    // 非 FP：0 局但有失分／被上壘、BB=0 且有三振 → 無限大（999999）
    if (col === 'p_k/bb' && num(stats.p_bb) === 0 && num(stats.p_k) > 0) return 999999;
    if (outs === 0 && ((col === 'p_era' && num(stats.p_er) > 0) || (col === 'p_whip' && num(stats.p_bb) + num(stats.p_h) > 0)
        || (col === 'p_bb/9' && num(stats.p_bb) > 0) || (col === 'p_h/9' && num(stats.p_h) > 0))) return 999999;
    return num(stats[col]);
}

/** 對戰比分（週次尚未結束，不套用投球局數下限）。settings：/matchups/stats 回傳的 settings。 */
export function computeScores(statsA, statsB, settings) {
    const isFp = settings?.scoring_type === 'Head-to-Head Fantasy Points';
    const weights = settings?.category_weights || { batter: {}, pitcher: {} };
    let a = 0, b = 0, ties = 0;
    const compare = (col, va, vb) => {
        if (va === vb) { ties += 1; return; }
        const lower = LOWER_IS_BETTER.has(col);
        if (lower ? va < vb : va > vb) a += 1; else b += 1;
    };
    for (const cat of settings?.batter_categories || []) {
        const col = batterColumn(cat);
        const va = num(statsA[col]), vb = num(statsB[col]);
        if (isFp) { const w = num(weights.batter?.[cat]); a += va * w; b += vb * w; } else compare(col, va, vb);
    }
    for (const cat of settings?.pitcher_categories || []) {
        const col = pitcherColumn(cat);
        const va = pitcherValue(col, statsA, isFp), vb = pitcherValue(col, statsB, isFp);
        if (isFp) { const w = num(weights.pitcher?.[cat]); a += round(va * w, 2); b += round(vb * w, 2); } else compare(col, va, vb);
    }
    return { score_a: isFp ? round(a, 2) : a, score_b: isFp ? round(b, 2) : b, ties };
}

/** 對戰列表：本週數據併入今天的官網數據並重算比分。 */
export function applyBoxToMatchups(matchups, delta, settings) {
    return (matchups || []).map((m) => {
        const mdA = delta.managers.get(m.manager1_id);
        const mdB = delta.managers.get(m.manager2_id);
        if (!mdA && !mdB) return m;
        const manager1_stats = applyToManagerStats(m.manager1_stats, mdA);
        const manager2_stats = applyToManagerStats(m.manager2_stats, mdB);
        const s = computeScores(manager1_stats, manager2_stats, settings);
        return { ...m, manager1_stats, manager2_stats, score_a: s.score_a, score_b: s.score_b, tie_categories_count: settings?.scoring_type === 'Head-to-Head' ? s.ties : m.tie_categories_count, box_adjusted: true };
    });
}

/** 球員數據分頁：每位球員的週數據加上今天的差額（沒有這一列就新增）。 */
export function applyBoxToPlayerStats(playerStats, delta, settings) {
    const isFp = settings?.scoring_type === 'Head-to-Head Fantasy Points';
    const weights = settings?.category_weights || { batter: {}, pitcher: {} };
    const result = { batting: [...(playerStats?.batting || [])], pitching: [...(playerStats?.pitching || [])] };
    for (const entry of delta.players.values()) {
        const list = entry.kind === 'batter' ? result.batting : result.pitching;
        let idx = list.findIndex((r) => r.manager_id === entry.manager_id && r.player_id === entry.player_id);
        const base = idx >= 0 ? { ...list[idx] } : { manager_id: entry.manager_id, player_id: entry.player_id, player_name: entry.player_name, player_team: entry.player_team };
        const c = entry.counts;
        if (entry.kind === 'batter') {
            [...BAT_KEYS, 'errors'].forEach((k) => { base[k] = num(base[k]) + num(c[k]); });
            Object.assign(base, derivedBatting(base));
            if (isFp) base.fp = calculateFantasyPoints(base, settings.batter_categories || [], weights.batter);
        } else {
            [...PIT_KEYS, 'sv+hld'].forEach((k) => { base[k] = num(base[k]) + num(c[k]); });
            const d = derivedPitching(base);
            base.ip_display = d.ip; base.era = d.era; base.whip = d.whip; base['k/9'] = d['k/9']; base['bb/9'] = d['bb/9']; base['h/9'] = d['h/9'];
            base['k/bb'] = num(base.bb) === 0 && num(base.k) > 0 ? null : d['k/bb'];
            base['win%'] = d['win%']; base.obpa = d.obpa;
            if (isFp) base.fp = calculateFantasyPoints(base, settings.pitcher_categories || [], weights.pitcher);
        }
        if (idx >= 0) list[idx] = base; else list.push(base);
    }
    return result;
}
