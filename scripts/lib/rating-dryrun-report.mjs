// 積分系統（issue #484）乾跑：把從資料庫讀出來的資料算成報告。不連資料庫，輸入輸出都是純資料，方便測試。
// 報告只含彙總數字；玩家與聯盟一律不出現識別資訊。
import {
  START_RATING, TIERS, tierOf, runElo, mean, std, quantiles, histogram, pearson, spearman, spearmanBrown, seededShuffle,
  LOWER_IS_BETTER, BATTER_RATE_COLS, PITCHER_RATE_COLS, categoryColumn, groupPercentiles, skillPoints, leagueStrength,
  usesCategoryShare, weekParity, aggregateManagerWeeks,
} from './rating-dryrun-core.mjs'

const num = (v) => (v == null ? NaN : Number(v))
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—')
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—')
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '—')
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—')
const QS = [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1]
const QS_LABEL = ['最小', 'P5', 'P25', '中位', 'P75', 'P95', '最大']
const MIN_GROUP = 8 // 全站百分位的樣本數下限，不足視為中性
const WEEKS_WINDOW = 4

const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((r) => `| ${r.join(' | ')} |`),
].join('\n')
const qRow = (label, values, fmt = f1) => [label, ...quantiles(values, QS).map(fmt)]

const isFp = (l) => l.scoring_type === 'Head-to-Head Fantasy Points'

/** a 方的類別得分比例：只有 Head-to-Head 用（與 src/lib/shared/rating.js 的 matchScore 一致）；One Win、Fantasy Points 一律 null（只看勝負） */
export function shareOf(league, m, cats) {
  if (!usesCategoryShare(league.scoring_type)) return null
  const c = cats.get(m.id) || { a: m.score_a, b: m.score_b, tie: m.tie_cats || 0 }
  const total = c.a + c.b + c.tie
  return total > 0 ? (c.a + 0.5 * c.tie) / total : null
}

/** data：{ leagues, matchups, cats, weekly } 的形狀見 scripts/rating-dryrun.mjs 的 loadData */
export function analyze(data) {
  const leagues = data.leagues
  const byId = new Map(leagues.map((l) => [l.league_id, l]))
  const real = leagues.filter((l) => !l.test)
  const realIds = new Set(real.map((l) => l.league_id))
  const out = { counts: {}, sections: {} }

  // ── a. 聯盟與設定分布 ─────────────────────────────────────
  const matchupsReal = data.matchups.filter((m) => realIds.has(m.league_id))
  const finalized = (m) => m.b != null && (m.winner != null || m.is_tie)
  const byType = {}
  for (const l of real) {
    const t = (byType[l.scoring_type] ||= { leagues: 0, teams: 0, matchups: 0, weeks: new Set() })
    t.leagues++
    t.teams += l.members
  }
  for (const m of matchupsReal) {
    const t = byType[byId.get(m.league_id).scoring_type]
    if (finalized(m)) {
      t.matchups++
      t.weeks.add(`${m.league_id}|${m.week_number}`)
    }
  }
  const combos = new Map()
  for (const l of real) {
    const key = [l.scoring_type, [...l.batter_cats].sort().join(','), [...l.pitcher_cats].sort().join(',')].join('||')
    const c = combos.get(key) || { scoring: l.scoring_type, batter: [...l.batter_cats].sort(), pitcher: [...l.pitcher_cats].sort(), leagues: 0, teams: 0, matchups: 0 }
    c.leagues++
    c.teams += l.members
    combos.set(key, c)
  }
  for (const m of matchupsReal) {
    if (!finalized(m)) continue
    const l = byId.get(m.league_id)
    const key = [l.scoring_type, [...l.batter_cats].sort().join(','), [...l.pitcher_cats].sort().join(',')].join('||')
    combos.get(key).matchups++
  }
  const catUse = new Map()
  for (const l of real) {
    if (isFp(l)) continue
    for (const [type, list] of [['batter', l.batter_cats], ['pitcher', l.pitcher_cats]]) {
      for (const text of list) {
        const col = categoryColumn(type, text)
        catUse.set(col, (catUse.get(col) || 0) + 1)
      }
    }
  }
  out.sections.a = {
    allLeagues: leagues.length,
    testLeagues: leagues.length - real.length,
    realLeagues: real.length,
    byType,
    combos: [...combos.values()].sort((x, y) => y.leagues - x.leagues),
    catUse: [...catUse.entries()].sort((x, y) => y[1] - x[1]),
    categoryLeagues: real.filter((l) => !isFp(l)).length,
    memberQs: quantiles(real.map((l) => l.members), [0, 0.25, 0.5, 0.75, 1]),
    smallLeagues: real.filter((l) => l.members <= 2).length,
  }

  // ── b. 資料結構與可行性 ───────────────────────────────────
  const nonBye = matchupsReal.filter((m) => m.b != null)
  const finals = nonBye.filter(finalized)
  const withCats = finals.filter((m) => data.cats.has(m.id))
  let mismatch = 0
  let mismatchChecked = 0
  for (const m of finals) {
    const l = byId.get(m.league_id)
    const c = data.cats.get(m.id)
    if (!c || isFp(l)) continue
    mismatchChecked++
    if (c.a !== m.score_a || c.b !== m.score_b) mismatch++
  }
  const weeklyKey = (league, week, mgr) => `${league}|${week}|${mgr}`
  const weeklyReal = data.weekly.filter((r) => realIds.has(r.league_id))
  const weeklySet = new Set(weeklyReal.map((r) => weeklyKey(r.league_id, r.week_number, r.manager_id)))
  let sidesMissing = 0
  for (const m of finals) {
    if (!weeklySet.has(weeklyKey(m.league_id, m.week_number, m.a))) sidesMissing++
    if (!weeklySet.has(weeklyKey(m.league_id, m.week_number, m.b))) sidesMissing++
  }
  const wtype = {}
  for (const r of weeklyReal) wtype[r.week_type] = (wtype[r.week_type] || 0) + 1
  const mdates = matchupsReal.map((m) => m.end_date).sort()
  out.sections.b = {
    matchupsAll: data.matchups.length,
    matchupsReal: matchupsReal.length,
    nonBye: nonBye.length,
    byes: matchupsReal.length - nonBye.length,
    finalized: finals.length,
    undecided: nonBye.length - finals.length,
    ties: finals.filter((m) => m.is_tie).length,
    playoffs: finals.filter((m) => m.week_type === 'playoffs').length,
    withCats: withCats.length,
    mismatch,
    mismatchChecked,
    weeklyRows: weeklyReal.length,
    wtype,
    sidesMissing,
    minEnd: mdates[0],
    maxEnd: mdates[mdates.length - 1],
    statusCounts: real.reduce((acc, l) => ((acc[l.status] = (acc[l.status] || 0) + 1), acc), {}),
    archivedReal: real.filter((l) => l.archived).length,
  }

  // ── c. 續聯盟與測試標記（資料面）──────────────────────────
  const renewed = leagues.filter((l) => l.renewed_from)
  out.sections.c = {
    renewedCount: renewed.length,
    renewedBothTest: renewed.filter((l) => l.test && byId.get(l.renewed_from)?.test).length,
    renewedTestMismatch: renewed.filter((l) => Boolean(l.test) !== Boolean(byId.get(l.renewed_from)?.test)).length,
  }

  // ── d. 戰績分乾跑 ─────────────────────────────────────────
  const rated = finals.map((m) => {
    const l = byId.get(m.league_id)
    const shareA = shareOf(l, m, data.cats)
    return { id: m.id, batch: m.end_date, a: m.a, b: m.b, result: m.is_tie ? 'tie' : m.winner === m.a ? 'a' : 'b', shareA, playoff: m.week_type === 'playoffs', league: m.league_id, week: m.week_number }
  })
  // 「缺統計列」= 該隊該週在週統計裡沒有列（統計列只在有數據時才會產生）。這只代表沒有資料，不足以直接證明玩家從未排過陣容。
  const hasRow = (m, p) => weeklySet.has(weeklyKey(m.league, m.week, p))
  const withBothRows = rated.filter((m) => hasRow(m, m.a) && hasRow(m, m.b))
  const teamRows = new Map()
  for (const r of weeklyReal) teamRows.set(`${r.league_id}|${r.manager_id}`, (teamRows.get(`${r.league_id}|${r.manager_id}`) || 0) + 1)
  const teamsAll = new Set()
  for (const m of rated) { teamsAll.add(`${m.league}|${m.a}`); teamsAll.add(`${m.league}|${m.b}`) }
  const neverTeams = [...teamsAll].filter((k) => !teamRows.has(k))
  const neverMgrs = new Set(neverTeams.map((k) => k.split('|')[1]))
  // 兩種定義分開算：任一方當週缺列（含整季都沒有列的球隊）／涉及「整季完全沒有統計列」的球隊／只是部分週次缺列／雙方當週都缺
  const neverSet = new Set(neverTeams)
  const missingAny = rated.length - withBothRows.length
  const neverInvolved = rated.filter((m) => neverSet.has(`${m.league}|${m.a}`) || neverSet.has(`${m.league}|${m.b}`))
  const withoutNever = rated.filter((m) => !(neverSet.has(`${m.league}|${m.a}`) || neverSet.has(`${m.league}|${m.b}`)))
  const bothMissing = rated.filter((m) => !hasRow(m, m.a) && !hasRow(m, m.b)).length
  const mgrWithRows = new Set(weeklyReal.map((r) => r.manager_id))
  const main = runElo(rated)
  const players = [...main.ratings.keys()]
  const sum = players.reduce((s, p) => s + main.ratings.get(p), 0)
  const finalR = players.map((p) => main.ratings.get(p))
  const gamesArr = players.map((p) => main.games.get(p))
  const variant = (name, opts, matchups = rated, key = '') => {
    const r = runElo(matchups, opts)
    let maxDiff = 0
    let over1 = 0
    const present = players.filter((p) => r.ratings.has(p))
    for (const p of present) {
      const d = Math.abs(r.ratings.get(p) - main.ratings.get(p))
      if (d > maxDiff) maxDiff = d
      if (d > 1) over1++
    }
    const vals = present.map((p) => r.ratings.get(p))
    return { key, name, maxDiff, over1, compared: present.length, sd: std(vals), p5: quantiles(vals, [0.05])[0], p95: quantiles(vals, [0.95])[0], sum: vals.reduce((s, x) => s + x, 0) }
  }
  const shuffles = [1, 2, 3].map((seed) => variant(`同批次內打亂處理順序（種子 ${seed}）`, {}, seededShuffle(rated, seed)))
  const variants = [
    variant('K 取兩人較大者', { kMode: 'max' }),
    variant('一場一場滾動（不用週初分）', { rolling: true }),
    variant('所有計分方式都只看勝負（對照：連 Head-to-Head 也不用類別比例）', {}, rated.map((m) => ({ ...m, shareA: null })), 'winLossOnly'),
    variant(`排除任一方當週缺統計列的對戰（共 ${missingAny} 場，含整季都沒有統計列的球隊）`, {}, withBothRows, 'dropMissingAny'),
    variant(`只排除涉及整季完全沒有統計列的球隊的對戰（共 ${neverInvolved.length} 場）`, {}, withoutNever, 'dropNever'),
    ...shuffles,
  ]
  const perBatch = new Map()
  for (const m of rated) perBatch.set(m.batch, (perBatch.get(m.batch) || 0) + 1)
  const mgrLeagues = new Map()
  const mgrBatch = new Map()
  for (const m of rated) {
    for (const p of [m.a, m.b]) {
      if (!mgrLeagues.has(p)) mgrLeagues.set(p, new Set())
      mgrLeagues.get(p).add(m.league)
      const k = `${p}|${m.batch}`
      mgrBatch.set(k, (mgrBatch.get(k) || 0) + 1)
    }
  }
  const tierAll = TIERS.map((t) => ({ name: t.name, min: t.min, max: t.max, n: finalR.filter((r) => tierOf(r) === t).length }))
  const tierSettled = TIERS.map((t) => ({ name: t.name, n: players.filter((p) => main.games.get(p) >= 10 && tierOf(main.ratings.get(p)) === t).length }))
  out.sections.d = {
    matches: main.matches,
    batches: main.batches,
    players: players.length,
    sum,
    expectedSum: START_RATING * players.length,
    mean: mean(finalR),
    sd: std(finalR),
    qs: quantiles(finalR, QS),
    hist: histogram(finalR, { width: 25, min: 350, max: 700 }),
    tierAll,
    tierSettled,
    settled: players.filter((p) => main.games.get(p) >= 10).length,
    onlyOne: gamesArr.filter((g) => g === 1).length,
    under10: gamesArr.filter((g) => g < 10).length,
    gamesQs: quantiles(gamesArr, QS),
    batchSizeQs: quantiles([...perBatch.values()], [0, 0.25, 0.5, 0.75, 1]),
    multiLeagueMgrs: [...mgrLeagues.values()].filter((s) => s.size > 1).length,
    sameBatchMulti: new Set([...mgrBatch.entries()].filter(([, n]) => n > 1).map(([k]) => k.split('|')[0])).size,
    sameBatchEvents: [...mgrBatch.values()].filter((n) => n > 1).length,
    variants,
    noRowMatches: missingAny,
    neverInvolvedMatches: neverInvolved.length,
    partialOnlyMatches: missingAny - neverInvolved.length,
    bothMissingMatches: bothMissing,
    neverTeams: neverTeams.length,
    neverMgrs: neverMgrs.size,
    neverOnlyMgrs: [...neverMgrs].filter((p) => !mgrWithRows.has(p)).length,
    neverMeanRating: mean([...neverMgrs].filter((p) => main.ratings.has(p)).map((p) => main.ratings.get(p))),
    neverMinRating: Math.min(...[...neverMgrs].filter((p) => main.ratings.has(p)).map((p) => main.ratings.get(p)), Infinity),
    tierCandidates: quantiles(finalR, [0.1, 0.3, 0.7, 0.9, 0.97]),
    shareCoverage: rated.filter((m) => m.shareA != null).length,
    maxAbsRating: Math.max(...finalR.map((r) => Math.abs(r - START_RATING))),
  }

  // ── e. 全站週表現 P 與實力分 ──────────────────────────────
  out.sections.e = analyzeSkill({ data, real, byId, main, players })
  return out
}

const bandOfSlots = (n) => (n <= 16 ? 'S' : n <= 18 ? 'M' : 'L')
const slotsOfLeague = (l) => Object.entries(l.roster_positions || {}).filter(([k]) => !['BN', 'Minor', 'IL', 'NA'].includes(k)).reduce((s, [, v]) => s + (Number(v) || 0), 0)

function analyzeSkill(args) {
  const base = skillRun(args, null)
  const banded = skillRun(args, (l) => bandOfSlots(slotsOfLeague(l)))
  const pick = (r) => ({
    pSd: r.pSd, smallGroups: r.smallGroups, neutralEvals: r.neutralEvals, evals: r.evals, skillSd: r.skillSd,
    reliability: r.reliability, rHalves: r.rHalves, spearmanSkillRating: r.spearmanSkillRating, spearmanPWinRate: r.spearmanPWinRate,
    leagueMeanPSd: r.leagueMeanPSd, slotSpearman: r.slotSpearman, groupSizeQs: r.groupSizeQs,
  })
  // 主要結果採「依先發格數分組」（見報告：不分組時聯盟設定會推高 P）；不分組的結果只用來對照
  return { ...banded, banded: pick(banded), unbanded: { ...pick(base), slotQs: base.slotQs, slotBuckets: base.slotBuckets, noiseSd: base.noiseSd, leagueMeanPQs: base.leagueMeanPQs } }
}

function skillRun({ data, real, byId, main, players }, bandOf) {
  const catLeagueIds = new Set(real.filter((l) => !isFp(l)).map((l) => l.league_id))
  const fpIds = new Set(real.filter(isFp).map((l) => l.league_id))
  const rows = data.weekly.filter((r) => catLeagueIds.has(r.league_id) && (r.week_type === 'regular_season' || r.week_type === 'playoffs'))
  const fpRows = data.weekly.filter((r) => fpIds.has(r.league_id) && (r.week_type === 'regular_season' || r.week_type === 'playoffs'))
  const active = (r) => num(r.b_pa) > 0 || num(r.p_outs) > 0
  const tw = rows.map((r, i) => ({ i, r, id: i, league: r.league_id, mgr: r.manager_id, ws: r.ws, active: active(r), scores: [] }))
  const leagueCols = new Map()
  for (const l of real) {
    if (isFp(l)) continue
    const cols = []
    for (const [type, list] of [['batter', l.batter_cats], ['pitcher', l.pitcher_cats]]) for (const text of list) cols.push(categoryColumn(type, text))
    leagueCols.set(l.league_id, cols)
  }
  // 每個 (週起始日, 類別) 一個樣本池：全站所有「有排陣容的類別制球隊」
  const groups = new Map()
  let missingCol = 0
  for (const t of tw) {
    if (!t.active) continue
    for (const col of leagueCols.get(t.league)) {
      if (!(col in t.r)) { missingCol++; continue }
      const qualifies = BATTER_RATE_COLS.has(col) ? num(t.r.b_ab) > 0 : PITCHER_RATE_COLS.has(col) ? num(t.r.p_outs) > 0 : true
      if (!qualifies) continue
      const v = num(t.r[col])
      if (!Number.isFinite(v)) continue
      const key = `${t.ws}|${col}|${bandOf ? bandOf(byId.get(t.league)) : ''}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push({ key: t.id, value: v })
    }
  }
  const pOf = new Map()
  const groupSizes = []
  let smallGroups = 0
  let smallGroupEvals = 0
  for (const [key, items] of groups) {
    const col = key.split('|')[1]
    groupSizes.push(items.length)
    if (items.length < MIN_GROUP) {
      smallGroups++
      smallGroupEvals += items.length
      continue
    }
    pOf.set(key, groupPercentiles(items, LOWER_IS_BETTER.has(col)))
  }
  let evals = 0
  let neutralEvals = 0
  for (const t of tw) {
    if (!t.active) continue
    for (const col of leagueCols.get(t.league)) {
      const g = pOf.get(`${t.ws}|${col}|${bandOf ? bandOf(byId.get(t.league)) : ''}`)
      const p = g?.get(t.id)
      evals++
      if (p == null) { neutralEvals++; t.scores.push(0.5) } else t.scores.push(p)
    }
    t.P = mean(t.scores)
  }
  const activeTw = tw.filter((t) => t.active)
  const allP = activeTw.map((t) => t.P)

  // 球隊／玩家層級
  const byMgr = new Map()
  for (const t of activeTw) {
    if (!byMgr.has(t.mgr)) byMgr.set(t.mgr, [])
    byMgr.get(t.mgr).push(t)
  }
  const skill = new Map()
  const seasonP = new Map()
  const mgrWeeks = new Map()
  for (const [mgr, list] of byMgr) {
    // 同一位玩家同一週在多個聯盟有球隊時，先依（玩家, 週起始日）把 P 平均成一個，再取近 4 週與奇偶週
    const weeks = aggregateManagerWeeks(list)
    mgrWeeks.set(mgr, weeks)
    const recent = weeks.slice(-WEEKS_WINDOW)
    skill.set(mgr, skillPoints(mean(recent.map((w) => w.P)), recent.length))
    seasonP.set(mgr, mean(weeks.map((w) => w.P)))
  }
  // 信度：依日曆週別的奇偶切分（同一週一定在同一組，與資料列順序無關）
  const odd = []
  const even = []
  const firstHalf = []
  const secondHalf = []
  for (const weeks of mgrWeeks.values()) {
    if (weeks.length < 8) continue
    const o = weeks.filter((w) => weekParity(w.ws) === 0).map((w) => w.P)
    const ev = weeks.filter((w) => weekParity(w.ws) === 1).map((w) => w.P)
    if (o.length && ev.length) {
      odd.push(mean(o))
      even.push(mean(ev))
    }
    const h = Math.floor(weeks.length / 2)
    firstHalf.push(mean(weeks.slice(0, h).map((w) => w.P)))
    secondHalf.push(mean(weeks.slice(h).map((w) => w.P)))
  }
  const rOddEven = pearson(odd, even)
  // 戰績分 vs 實力分
  const both = [...skill.keys()].filter((p) => main.ratings.has(p) && main.games.get(p) >= 10)
  const A = both.map((p) => skill.get(p))
  const R = both.map((p) => main.ratings.get(p))
  const diff = both.map((p) => skill.get(p) - main.ratings.get(p))
  // 勝率 vs 季平均 P
  const wins = new Map()
  const gms = new Map()
  const addWl = (p, v) => { wins.set(p, (wins.get(p) || 0) + v); gms.set(p, (gms.get(p) || 0) + 1) }
  for (const m of data.matchups) {
    if (!catLeagueIds.has(m.league_id) || m.b == null || !(m.winner != null || m.is_tie)) continue
    const va = m.is_tie ? 0.5 : m.winner === m.a ? 1 : 0
    addWl(m.a, va)
    addWl(m.b, 1 - va)
  }
  const wrP = [...seasonP.keys()].filter((p) => gms.get(p) >= 8)
  // 聯盟層級
  const leagueP = new Map()
  for (const t of activeTw) {
    if (!leagueP.has(t.league)) leagueP.set(t.league, [])
    leagueP.get(t.league).push(t.P)
  }
  const leagueMeans = [...leagueP.values()].map(mean)
  // 設定干擾：先發格數越多的聯盟，同一批球員的類別累計值本來就越高，百分位會被設定而不是玩家實力推高
  const slotsOf = slotsOfLeague
  const slotLeagues = [...leagueP.keys()]
  const slotVals = slotLeagues.map((id) => slotsOf(byId.get(id)))
  const slotSpearman = spearman(slotVals, slotLeagues.map((id) => mean(leagueP.get(id))))
  const slotQs = quantiles(slotVals, [0, 0.25, 0.5, 0.75, 1])
  const slotSorted = [...slotLeagues].sort((x, y) => slotsOf(byId.get(x)) - slotsOf(byId.get(y)))
  const third = Math.floor(slotSorted.length / 3)
  const slotBuckets = [slotSorted.slice(0, third), slotSorted.slice(third, 2 * third), slotSorted.slice(2 * third)].map((ids) => ({
    n: ids.length,
    slots: ids.length ? `${slotsOf(byId.get(ids[0]))}–${slotsOf(byId.get(ids[ids.length - 1]))}` : '—',
    meanP: mean(ids.map((id) => mean(leagueP.get(id)))),
  }))
  const members = new Map()
  for (const t of activeTw) {
    if (!members.has(t.league)) members.set(t.league, new Set())
    members.get(t.league).add(t.mgr)
  }
  const lsi = []
  for (const [lid, set] of members) {
    const l = byId.get(lid)
    lsi.push(leagueStrength([...set].map((p) => skill.get(p)).filter(Number.isFinite), l.members))
  }
  const leagueRatingMeans = []
  const leagueMgrRatings = new Map()
  for (const m of data.matchups) {
    if (!realIdsHas(real, m.league_id) || m.b == null) continue
    if (!leagueMgrRatings.has(m.league_id)) leagueMgrRatings.set(m.league_id, new Set())
    leagueMgrRatings.get(m.league_id).add(m.a)
    leagueMgrRatings.get(m.league_id).add(m.b)
  }
  for (const set of leagueMgrRatings.values()) leagueRatingMeans.push(mean([...set].filter((p) => main.ratings.has(p)).map((p) => main.ratings.get(p))))
  const skillVals = [...skill.values()]
  const inactive = tw.length - activeTw.length
  return {
    catTeamWeeks: tw.length,
    activeTeamWeeks: activeTw.length,
    inactiveTeamWeeks: inactive,
    fpTeamWeeks: fpRows.length,
    fpManagers: new Set(fpRows.map((r) => r.manager_id)).size,
    fpOnlyManagers: [...new Set(fpRows.map((r) => r.manager_id))].filter((p) => !skill.has(p)).length,
    groupCount: groups.size,
    groupSizeQs: quantiles(groupSizes, [0, 0.25, 0.5, 0.75, 1]),
    smallGroups,
    smallGroupEvals,
    evals,
    neutralEvals,
    missingCol,
    pQs: quantiles(allP, QS),
    pMean: mean(allP),
    pSd: std(allP),
    managersWithSkill: skill.size,
    skillMean: mean(skillVals),
    skillSd: std(skillVals),
    skillQs: quantiles(skillVals, QS),
    managersBoth: both.length,
    spearmanSkillRating: spearman(A, R),
    diffQs: quantiles(diff, QS),
    pullQs: quantiles(diff.map((d) => 0.1 * d), QS),
    pullMeanAbs: mean(diff.map((d) => Math.abs(0.1 * d))),
    diffMean: mean(diff),
    reliabilityManagers: odd.length,
    rOddEven,
    reliability: spearmanBrown(rOddEven),
    rHalves: pearson(firstHalf, secondHalf),
    spearmanPWinRate: spearman(wrP.map((p) => seasonP.get(p)), wrP.map((p) => wins.get(p) / gms.get(p))),
    winRateManagers: wrP.length,
    leagueMeanPQs: quantiles(leagueMeans, [0, 0.25, 0.5, 0.75, 1]),
    leagueMeanPSd: std(leagueMeans),
    leagueCountP: leagueMeans.length,
    slotSpearman,
    slotQs,
    slotBuckets,
    noiseSd: std(allP) / Math.sqrt(activeTw.length / Math.max(1, leagueMeans.length)),
    lsiQs: quantiles(lsi.map((x) => x.lsi), [0, 0.25, 0.5, 0.75, 1]),
    multQs: quantiles(lsi.map((x) => x.multiplier), [0, 0.25, 0.5, 0.75, 1]),
    leagueRatingMeanQs: quantiles(leagueRatingMeans, [0, 0.25, 0.5, 0.75, 1]),
    leagueRatingMeanSd: std(leagueRatingMeans),
  }
}
const realIdsHas = (real, id) => real.some((l) => l.league_id === id)

export function render(a, { generatedAt, note = '' } = {}) {
  const s = a.sections
  const L = []
  const push = (...x) => L.push(...x)
  push('# 積分系統乾跑報告（issue #484 PR 1）', '')
  push(`> 產生時間：${generatedAt || '—'}。資料來源：正式資料庫（唯讀交易，沒有寫入）。只含彙總數字，不含任何玩家或聯盟識別資訊。`)
  if (note) push(`> ${note}`)
  push('', '## 1. 資料範圍與聯盟設定', '')
  push(`- 資料庫聯盟共 **${s.a.allLeagues}** 個，其中測試盟（\`test_league\`）**${s.a.testLeagues}** 個，排除後正式盟 **${s.a.realLeagues}** 個（本報告後面都是排除測試盟的數字）。`)
  push(`- 正式盟成員數（隊數）：最小 ${s.a.memberQs[0]}、P25 ${s.a.memberQs[1]}、中位 ${s.a.memberQs[2]}、P75 ${s.a.memberQs[3]}、最大 ${s.a.memberQs[4]}；成員數 ≤ 2 的小聯盟 ${s.a.smallLeagues} 個。`, '')
  push(table(['計分方式', '聯盟數', '隊數（成員）', '已定案對戰', '對戰週數（聯盟×週）'],
    Object.entries(s.a.byType).map(([k, v]) => [k, v.leagues, v.teams, v.matchups, v.weeks.size])), '')
  push(`**類別設定組合**：${s.a.combos.length} 種（計分方式 × 打擊類別 × 投手類別完全相同才算同一種）。前幾名：`, '')
  push(table(['計分方式', '聯盟數', '隊數', '已定案對戰', '打擊類別', '投手類別'],
    s.a.combos.slice(0, 10).map((c) => [c.scoring.replace('Head-to-Head', 'H2H'), c.leagues, c.teams, c.matchups, c.batter.join(', ') || '—', c.pitcher.join(', ') || '—'])), '')
  push(`類別制（含 One Win）聯盟共 ${s.a.categoryLeagues} 個；各統計欄位被多少個聯盟採用（全站共同百分位只能比「有用到同一類別」的隊伍）：`, '')
  push(table(['統計欄位', '聯盟數'], s.a.catUse.map(([col, n]) => [`\`${col}\``, n])), '')
  push('## 2. 資料結構與可行性', '')
  push('| 需要的資料 | 在哪裡 | 結論 |', '|---|---|---|')
  push(`| 每場對戰的勝負 | \`league_matchups.winner_manager_id\`／\`is_tie\` | 可取得。已定案 = \`winner_manager_id\` 不為空或 \`is_tie\`；\`manager_id_b\` 為空是輪空（本資料 ${s.b.byes} 場）。 |`)
  push(`| 類別比分 | \`league_matchups.score_a/score_b\`（類別制 = 贏下的類別數，\`tie_categories_count\` = 平手類別數）；封存聯盟另有 \`archived_matchup_categories\`（每類別勝負） | 可取得。**只有 Head-to-Head 用類別得分比例**；One Win 與 Fantasy Points 都只看勝負（對照 \`src/lib/shared/rating.js\` 的 \`matchScore\`）。Fantasy Points 的 score 是權重加總積分，不能換成類別比例。 |`)
  push(`| 球隊每週各類別成績 | \`v_weekly_manager_stats\`（封存聯盟讀 \`archived_weekly_manager_stats\`，其餘即時計算），key = (league_id, week_number, manager_id)，欄位 \`b_*\`／\`p_*\`／\`week_start\` | 可取得，可算全站百分位。 |`)
  push('', `- 正式盟對戰 ${s.b.matchupsReal} 場（非輪空 ${s.b.nonBye}、已定案 ${s.b.finalized}、未定案 ${s.b.undecided}，其中和局 ${s.b.ties}、季後賽 ${s.b.playoffs}）。對戰結束日範圍 ${s.b.minEnd} ～ ${s.b.maxEnd}。`)
  push(`- 正式盟狀態：${Object.entries(s.b.statusCounts).map(([k, v]) => `${k} ${v}`).join('、')}；已封存 ${s.b.archivedReal} 個。`)
  push(`- 類別明細覆蓋：已定案對戰中有 \`archived_matchup_categories\` 明細的 ${s.b.withCats} 場（${pct(s.b.withCats, s.b.finalized)}）。`)
  push(`- 一致性檢查：類別制／One Win 對戰中，明細算出的類別得分與 \`score_a/score_b\` 不同的 ${s.b.mismatch} 場（檢查 ${s.b.mismatchChecked} 場）。`)
  push(`- 週統計列 ${s.b.weeklyRows} 列（${Object.entries(s.b.wtype).map(([k, v]) => `${k} ${v}`).join('、')}）；已定案對戰的雙方當週缺統計列的有 ${s.b.sidesMissing} 邊（第 4 節另有以對戰為單位的拆解）。`, '')
  push('### 缺口', '')
  push('- \`tie_categories_count\` 只有「Head-to-Head」會寫入，One Win 固定為 0。積分只有 Head-to-Head 用類別得分比例（可由 \`score_a／score_b／tie_categories_count\` 算，上面的一致性檢查已確認與每類別明細相符）；One Win 只看勝負，不需要平手類別數。封存聯盟才有 \`archived_matchup_categories\` 明細，新賽季的聯盟沒有，結算函式不要依賴它。')
  push('- \`archived_matchup_categories\` 與 \`archived_weekly_manager_stats\` 只含已封存聯盟；進行中的聯盟要用 \`v_weekly_manager_stats\`（即時計算，較慢，結算函式要考慮效能與只算已結束的週）。')
  push('- 和局（\`is_tie\`）在季後賽另有 \`tiebreak_winner_id\`；積分一律視為和局（0.5），不採用加賽勝者。')
  push('- Fantasy Points 各聯盟的權重不同（\`league_stat_category_weights\`），積分不能跨聯盟比較，**不納入全站週表現 P**。', '')
  push('## 3. 續聯盟與測試標記', '')
  push(`- 資料庫有 ${s.c.renewedCount} 個續開來的聯盟（\`renewed_from\` 不為空）；其中來源與新聯盟都被標為測試盟的 ${s.c.renewedBothTest} 個；兩者標記不一致的 ${s.c.renewedTestMismatch} 個。`)
  push('- 程式面（讀 \`src/app/api/league-settings/route.js\`、\`membership/renew.js\`、\`adminLeague\`）：建立續開聯盟時只寫入 \`renewed_from\`，**沒有任何地方複製 \`test_league\` 標記**；標記只有後台「聯盟監控」的 \`POST /api/admin/leagues/[leagueId]/test-flag\` 會寫。\`test_league\` 只有 \`league_id\` 一欄，沒有時間或操作者欄位，無法從資料判斷標記是誰、何時加的；依程式面**推論**，該續開測試聯盟的標記應是後台手動補標（資料庫沒有操作者與時間紀錄，無法證實）。')
  push('- **建議補在哪裡（本 PR 不修）**：(1) 建立聯盟 API 在寫入 \`renewed_from\` 之後，若來源聯盟在 \`test_league\` 就同步 upsert 新聯盟；或 (2) 資料庫在 \`league_settings\` 加 AFTER INSERT 觸發器，\`renewed_from\` 不為空且來源在 \`test_league\` 時插入。另外結算函式可在「排除測試盟」時順著 \`renewed_from\` 鏈檢查，雙重保險。', '')
  push('## 4. 戰績分乾跑（不含實力分／LSI）', '')
  push('規則：已定案、非輪空、非測試盟的對戰；依結束日分批，**同一批一律用批次開始時的戰績分與場數**；同一場雙方 K 相同（兩人平均），定位期 K = 36、之後 24、季後賽 × 1.5；S：**只有 Head-to-Head** 用 0.7 × 勝負 + 0.3 × 類別得分比例，One Win 與 Fantasy Points 只看勝負；E 的分母 200。', '')
  push(`- 結算 ${s.d.matches} 場、${s.d.batches} 個批次（同一結束日算一批；每批 ${s.d.batchSizeQs[0]}–${s.d.batchSizeQs[4]} 場，中位 ${s.d.batchSizeQs[2]}）；參賽玩家 **${s.d.players}** 人。`)
  push(`- 同時在多個聯盟的玩家 ${s.d.multiLeagueMgrs} 人；同一批次內有 2 場以上對戰的玩家 ${s.d.sameBatchMulti} 人（${s.d.sameBatchEvents} 次）。這些人用「週初分」與「滾動」會有差異（見下表）。`)
  push(`- **守恆檢查**：戰績分總和 ${f2(s.d.sum)}，應為 500 × ${s.d.players} = ${f2(s.d.expectedSum)}，差 ${(s.d.sum - s.d.expectedSum).toExponential(2)}。`)
  push(`- 場數：只打 1 場的 ${s.d.onlyOne} 人；不足 10 場（定位中）${s.d.under10} 人（${pct(s.d.under10, s.d.players)}）；已滿 10 場 ${s.d.settled} 人。`, '')
  push(table(['統計', ...QS_LABEL], [['最終戰績分', ...s.d.qs.map(f1)], ['每人已結算場數', ...s.d.gamesQs.map(f1)]]), '')
  push(`平均 ${f2(s.d.mean)}、標準差 ${f1(s.d.sd)}。`, '', '**直方圖（每格 25 分；兩端含界外值）**', '', '```')
  const maxN = Math.max(...s.d.hist.map((b) => b.n), 1)
  for (const b of s.d.hist) push(`${String(b.lo).padStart(3)}–${String(b.hi - 1).padEnd(3)} | ${'█'.repeat(Math.round((b.n / maxN) * 40))} ${b.n}`)
  push('```', '')
  push('**缺統計列的對戰（不等於棄隊）**：週統計列只在球隊有數據時才產生，「缺統計列」只代表該隊該週在週統計裡沒有資料，**不足以直接證明玩家從未排過陣容**（也可能是名單空白、球員當週沒上場、資料尚未產生）。兩種定義分開計算：', '')
  push(table(['定義', '場數', '佔已結算對戰'], [
    ['任一方當週缺統計列', s.d.noRowMatches, pct(s.d.noRowMatches, s.d.matches)],
    ['　其中：涉及「整季完全沒有任何統計列」的球隊', s.d.neverInvolvedMatches, pct(s.d.neverInvolvedMatches, s.d.matches)],
    ['　其中：只是部分週次缺統計列', s.d.partialOnlyMatches, pct(s.d.partialOnlyMatches, s.d.matches)],
    ['雙方當週都缺統計列', s.d.bothMissingMatches, pct(s.d.bothMissingMatches, s.d.matches)],
  ]), '')
  const dropAny = s.d.variants.find((v) => v.key === 'dropMissingAny')
  const dropNever = s.d.variants.find((v) => v.key === 'dropNever')
  push(`整季完全沒有任何統計列的球隊有 ${s.d.neverTeams} 支（${s.d.neverMgrs} 位玩家，其中 ${s.d.neverOnlyMgrs} 位在任何聯盟都沒有統計列）；這些玩家最終戰績分平均 ${f1(s.d.neverMeanRating)}、最低 ${f1(s.d.neverMinRating)}。`)
  push(`影響大小看下方穩健性表：排除**全部 ${s.d.noRowMatches} 場**（任一方當週缺列）後，有 ${dropAny.over1} 位玩家的戰績分差 > 1 分、最大差 ${f1(dropAny.maxDiff)} 分（**「${dropAny.over1} 位」是排除全部 ${s.d.noRowMatches} 場的結果**）；只排除涉及整季無統計列球隊的 ${s.d.neverInvolvedMatches} 場，則是 ${dropNever.over1} 位、最大差 ${f1(dropNever.maxDiff)} 分。`, '')
  push('**暫定分數段各等級人數**', '')
  push(table(['等級', '分數段', '全部玩家', '已滿 10 場'],
    s.d.tierAll.map((t, i) => [t.name, !Number.isFinite(t.min) ? `< ${t.max}` : !Number.isFinite(t.max) ? `≥ ${t.min}` : `${t.min}–${t.max - 1}`, `${t.n}（${pct(t.n, s.d.players)}）`, `${s.d.tierSettled[i].n}（${pct(s.d.tierSettled[i].n, s.d.settled)}）`])), '')
  push(`**以本季實際分布估計的分位數**（只有一季、人均約 ${f1(s.d.gamesQs[3])} 場，分布還沒完全展開，僅供參考）：P10 ${f1(s.d.tierCandidates[0])}、P30 ${f1(s.d.tierCandidates[1])}、P70 ${f1(s.d.tierCandidates[2])}、P90 ${f1(s.d.tierCandidates[3])}、P97 ${f1(s.d.tierCandidates[4])}。`, '')
  push('**穩健性檢查**（與主結果比較；差異以戰績分計）', '')
  push(table(['變體', '比較人數', '最大差異', '差 >1 分的人數', '標準差', 'P5', 'P95', '總和'],
    [['主結果（週初分、K 取平均）', s.d.players, '—', '—', f1(s.d.sd), f1(s.d.qs[1]), f1(s.d.qs[5]), f2(s.d.sum)],
      ...s.d.variants.map((v) => [v.name, v.compared, f3(v.maxDiff), v.over1, f1(v.sd), f1(v.p5), f1(v.p95), f2(v.sum)])]), '')
  push('「比較人數」只計該變體仍有對戰的玩家（排除缺統計列的對戰後，完全沒有對戰的玩家就不比較）。', '')
  push('## 5. 全站週表現 P 與實力分試算', '')
  const e = s.e
  push('**活躍隊判定**：該隊該週 `b_pa > 0` 或 `p_outs > 0`（有任何打席或投球出局）。只比類別制與 One Win 聯盟；比率類（打率、防禦率等）沒有打數／出局的隊伍視為中性。每個 (週起始日, 統計欄位, 先發格數分組) 為一個樣本池（分組原因見後面的「設定校正試算」），樣本數不足 ' + MIN_GROUP + ' 視為中性（0.5）。P = 該隊所用類別的百分位平均（平手取平均名次，所以每個池平均恰為 0.5）。', '')
  push(`- 類別制（含 One Win）球隊週共 ${e.catTeamWeeks}（週統計裡有列的球隊週；缺列的見第 4 節），其中活躍 ${e.activeTeamWeeks}、有列但沒有打席與投球 ${e.inactiveTeamWeeks}。`)
  push(`- 樣本池 ${e.groupCount} 個，每池隊數：最小 ${e.groupSizeQs[0]}、P25 ${e.groupSizeQs[1]}、中位 ${e.groupSizeQs[2]}、P75 ${e.groupSizeQs[3]}、最大 ${e.groupSizeQs[4]}；樣本數不足的池 ${e.smallGroups} 個（涉及 ${e.smallGroupEvals} 筆類別評分）。類別評分共 ${e.evals} 筆，其中視為中性 ${e.neutralEvals} 筆（${pct(e.neutralEvals, e.evals)}）。`)
  push(`- Fantasy Points 聯盟：${e.fpTeamWeeks} 個球隊週（${e.fpManagers} 位玩家，其中只打 Fantasy Points 而沒有類別制資料、因此沒有實力分的 ${e.fpOnlyManagers} 人）不納入 P。`, '')
  push(table(['統計', ...QS_LABEL], [['球隊週 P', ...e.pQs.map(f3)], ['玩家實力分（近 4 週）', ...e.skillQs.map(f1)], ['實力分 − 戰績分（已滿 10 場）', ...e.diffQs.map(f1)], ['錨點拉回量 0.1 ×（實力分 − 戰績分）', ...e.pullQs.map(f2)]]), '')
  push(`- 球隊週 P：平均 ${f3(e.pMean)}、標準差 ${f3(e.pSd)}。有實力分的玩家 ${e.managersWithSkill} 人：平均 ${f1(e.skillMean)}、標準差 ${f1(e.skillSd)}（500 = 全站平均；樣本池只有有數據的隊伍，所以平均略高於 500 是預期，PR 4 仍要每週扣平均以守恆）。`)
  push(`- 戰績分與實力分都有的玩家 ${e.managersBoth} 人（已滿 10 場）：Spearman 相關 **${f3(e.spearmanSkillRating)}**；差異平均 ${f1(e.diffMean)}；錨點拉回量平均絕對值 ${f2(e.pullMeanAbs)} 分／週。`)
  push(`- **區分度（信度）**：${e.reliabilityManagers} 位有 ≥ 8 個活躍週的玩家（同週在多個聯盟有球隊的先平均成一個），依日曆週別奇偶切分，奇數週 vs 偶數週平均 P 的相關 r = ${f3(e.rOddEven)}，Spearman-Brown 校正後信度 ${f3(e.reliability)}；前半季 vs 後半季相關 ${f3(e.rHalves)}。信度 ≥ 0.7 代表「個人平均 P 的差異多半是穩定的實力差，不是週間雜訊」。`)
  push(`- 效度：${e.winRateManagers} 位玩家（≥ 8 場）季平均 P 與勝率的 Spearman 相關 ${f3(e.spearmanPWinRate)}。勝負是跟聯盟內對手比，P 是跟全站比，所以只會中度相關，不會接近 1。`)
  push('', '### 先發格數分組後再算 P（設定校正試算）', '')
  push('把樣本池再依聯盟先發格數分三組（≤ 16、17–18、≥ 19 格）比較，同組內才互比百分位：', '')
  push(table(['指標', '不分組', '依先發格數分組'], [
    ['聯盟平均 P 與先發格數的 Spearman', f3(e.unbanded.slotSpearman), f3(e.banded.slotSpearman)],
    ['聯盟平均 P 標準差', f3(e.unbanded.leagueMeanPSd), f3(e.banded.leagueMeanPSd)],
    ['球隊週 P 標準差', f3(e.unbanded.pSd), f3(e.banded.pSd)],
    ['玩家實力分標準差', f1(e.unbanded.skillSd), f1(e.banded.skillSd)],
    ['信度（Spearman-Brown）', f3(e.unbanded.reliability), f3(e.banded.reliability)],
    ['前半季 vs 後半季相關', f3(e.unbanded.rHalves), f3(e.banded.rHalves)],
    ['實力分與戰績分 Spearman', f3(e.unbanded.spearmanSkillRating), f3(e.banded.spearmanSkillRating)],
    ['季平均 P 與勝率 Spearman', f3(e.unbanded.spearmanPWinRate), f3(e.banded.spearmanPWinRate)],
    ['樣本數不足的池', e.unbanded.smallGroups, e.banded.smallGroups],
    ['視為中性的類別評分', `${e.unbanded.neutralEvals}／${e.unbanded.evals}`, `${e.banded.neutralEvals}／${e.banded.evals}`],
    ['每池隊數 中位', e.unbanded.groupSizeQs[2], e.banded.groupSizeQs[2]],
  ]), '')
  push('### 聯盟強度（僅觀察）', '')
  const u = e.unbanded
  push(`- 聯盟平均 P（不分組，${e.leagueCountP} 個類別制聯盟）：最小 ${f3(u.leagueMeanPQs[0])}、P25 ${f3(u.leagueMeanPQs[1])}、中位 ${f3(u.leagueMeanPQs[2])}、P75 ${f3(u.leagueMeanPQs[3])}、最大 ${f3(u.leagueMeanPQs[4])}；標準差 ${f3(u.leagueMeanPSd)}。若各聯盟的球員池相同，平均 P 會很接近 0.5；純雜訊下標準差約 ${f3(u.noiseSd)}，實際高出很多，代表聯盟之間有差異（但大半是設定造成，見下一項）。分組後標準差 ${f3(e.leagueMeanPSd)}，仍高於雜訊，剩下的才可能是聯盟強度。`)
  push(`- **設定干擾檢查**：聯盟先發格數（排除 BN／Minor／IL）最小 ${f1(u.slotQs[0])}、中位 ${f1(u.slotQs[2])}、最大 ${f1(u.slotQs[4])}；不分組時聯盟平均 P 與先發格數的 Spearman 相關 **${f3(u.slotSpearman)}**。依先發格數分三組的平均 P：${u.slotBuckets.map((b) => `${b.slots} 格（${b.n} 盟）${f3(b.meanP)}`).join('、')}。相關高代表 P 被「聯盟設定」而不是玩家實力推動，正式版必須先對設定做校正再算 P（上面的分組試算把相關降到 ${f3(e.slotSpearman)}）。`)
  push(`- 以下實力分與 LSI 都用「依先發格數分組」的 P。LSI（成員實力分平均，依成員數往 500 收縮）：最小 ${f1(e.lsiQs[0])}、P25 ${f1(e.lsiQs[1])}、中位 ${f1(e.lsiQs[2])}、P75 ${f1(e.lsiQs[3])}、最大 ${f1(e.lsiQs[4])}；對應 K 倍率：最小 ${f3(e.multQs[0])}、中位 ${f3(e.multQs[2])}、最大 ${f3(e.multQs[4])}。`)
  push(`- 對照：各聯盟成員的最終**戰績分**平均（純 Elo，只靠跨聯盟玩家串起來）：最小 ${f1(e.leagueRatingMeanQs[0])}、中位 ${f1(e.leagueRatingMeanQs[2])}、最大 ${f1(e.leagueRatingMeanQs[4])}；標準差 ${f1(e.leagueRatingMeanSd)}。`, '')
  return L.join('\n') + '\n'
}
