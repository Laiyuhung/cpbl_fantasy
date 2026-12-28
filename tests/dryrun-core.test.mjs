// 積分系統乾跑（scripts/lib/rating-dryrun-*.mjs）的純函式測試：不連資料庫。
// 乾跑的公式必須和 issue #484 一致；PR 2 的正式版純函式會用同一組例子對照。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  START_RATING, expectedScore, actualScore, matchK, runElo, tierOf, TIERS, quantiles, histogram, pearson, spearman, ranks,
  seededShuffle, categoryColumn, groupPercentiles, skillPoints, leagueStrength, mean,
  usesCategoryShare, weekParity, aggregateManagerWeeks,
} from '../scripts/lib/rating-dryrun-core.mjs'
import { analyze, render, shareOf } from '../scripts/lib/rating-dryrun-report.mjs'

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`)

test('預期勝率：issue 例子（540 對 520 = 0.557、540 對 580 = 0.387、同分 0.5）', () => {
  near(expectedScore(540, 520), 0.557, 0.001)
  near(expectedScore(540, 580), 0.387, 0.001)
  assert.equal(expectedScore(500, 500), 0.5)
  near(expectedScore(500, 560) + expectedScore(560, 500), 1, 1e-12)
})

test('實際成績：0.7 勝負 + 0.3 類別比例；沒有類別比例時只看勝負', () => {
  near(actualScore(1, 0.7), 0.91, 1e-9)
  near(actualScore(1, 0.6), 0.88, 1e-9)
  assert.equal(actualScore(0.5, null), 0.5)
  near(actualScore(0, 0.3), 0.09, 1e-9)
})

test('K：定位期 36、之後 24、季後賽 ×1.5；雙方不同時取平均或較大者', () => {
  assert.equal(matchK(20, 20, false), 24)
  assert.equal(matchK(0, 0, false), 36)
  assert.equal(matchK(5, 20, false), 30)
  assert.equal(matchK(5, 20, false, 'max'), 36)
  assert.equal(matchK(20, 20, true), 36)
})

test('例子：同分 10:0 完勝 +12、6:4 險勝約 +9（K = 24、場數已滿 10 場）', () => {
  const warm = (id) => Array.from({ length: 10 }, (_, i) => ({ id: `${id}${i}`, batch: `0${String(i).padStart(2, '0')}`, a: id, b: `x${id}${i}`, result: 'tie', shareA: null, playoff: false }))
  // 先讓 A、B 各打 10 場和局（對手各自獨立），分數仍是 500，場數滿 10
  const base = [...warm('A'), ...warm('B')]
  const full = runElo([...base, { id: 'g', batch: '999', a: 'A', b: 'B', result: 'a', shareA: 1, playoff: false }])
  near(full.ratings.get('A') - 500, 12, 1e-9)
  near(full.ratings.get('B') - 500, -12, 1e-9)
  const close = runElo([...base, { id: 'g', batch: '999', a: 'A', b: 'B', result: 'a', shareA: 0.6, playoff: false }])
  near(close.ratings.get('A') - 500, 24 * (0.88 - 0.5), 1e-9)
})

test('守恆：任意對戰後戰績分總和 = 500 × 人數（定位期 K 不同也成立）', () => {
  const ms = []
  for (let w = 0; w < 12; w++) {
    for (let i = 0; i < 6; i += 2) {
      ms.push({ id: `${w}${i}`, batch: `2026-05-${String(w + 1).padStart(2, '0')}`, a: `p${i}`, b: `p${(i + w + 1) % 6 === i ? (i + 3) % 6 : (i + w + 1) % 6}`, result: ['a', 'b', 'tie'][(w + i) % 3], shareA: (w % 5) / 4, playoff: w > 9 })
    }
  }
  const r = runElo(ms.filter((m) => m.a !== m.b))
  const players = [...r.ratings.keys()]
  near(players.reduce((s, p) => s + r.ratings.get(p), 0), START_RATING * players.length, 1e-9)
})

test('同一批次內的處理順序不影響結果；滾動算法在多場同批時結果不同', () => {
  // p0 同一批在兩個聯盟各打一場，滾動會讓第二場用到第一場之後的分數
  const ms = [
    { id: '1', batch: 'w1', a: 'p0', b: 'p1', result: 'a', shareA: 1, playoff: false },
    { id: '2', batch: 'w1', a: 'p0', b: 'p2', result: 'a', shareA: 1, playoff: false },
    { id: '3', batch: 'w1', a: 'p3', b: 'p4', result: 'b', shareA: 0.2, playoff: false },
    { id: '4', batch: 'w2', a: 'p0', b: 'p3', result: 'tie', shareA: 0.5, playoff: false },
    { id: '5', batch: 'w2', a: 'p1', b: 'p2', result: 'a', shareA: 0.7, playoff: true },
  ]
  const a = runElo(ms)
  for (const seed of [1, 2, 3, 4, 5]) {
    const b = runElo(seededShuffle(ms, seed))
    for (const [p, v] of a.ratings) assert.equal(b.ratings.get(p), v)
  }
  const rolled = runElo(ms, { rolling: true })
  near([...rolled.ratings.values()].reduce((s, x) => s + x, 0), 2500, 1e-9)
})

test('分級邊界：450／550／650／750 屬於較高一級', () => {
  assert.equal(tierOf(449.99).name, '青銅')
  assert.equal(tierOf(450).name, '白銀')
  assert.equal(tierOf(549.99).name, '白銀')
  assert.equal(tierOf(550).name, '黃金')
  assert.equal(tierOf(650).name, '白金')
  assert.equal(tierOf(750).name, '鑽石')
  assert.equal(tierOf(0).name, '青銅')
  assert.equal(TIERS.length, 5)
})

test('統計小工具：分位數、直方圖、排名、相關係數', () => {
  assert.deepEqual(quantiles([1, 2, 3, 4, 5], [0, 0.5, 1]), [1, 3, 5])
  near(quantiles([1, 2], [0.5])[0], 1.5, 1e-12)
  const h = histogram([1, 2, 12, 99], { width: 10, min: 0, max: 30 })
  assert.deepEqual(h.map((b) => b.n), [2, 1, 1]) // 99 併入最後一格
  assert.deepEqual(ranks([10, 20, 20, 30]), [0, 1.5, 1.5, 3])
  near(pearson([1, 2, 3, 4], [2, 4, 6, 8]), 1, 1e-12)
  near(spearman([1, 2, 3, 4], [10, 9, 8, 7]), -1, 1e-12)
})

test('類別文字 → 週統計欄位（與 update_matchup_scores 的對應規則一致）', () => {
  assert.equal(categoryColumn('batter', 'Home Runs (HR)'), 'b_hr')
  assert.equal(categoryColumn('batter', 'On-base + Slugging Percentage (OPS)'), 'b_ops')
  assert.equal(categoryColumn('pitcher', 'Saves + Holds (SV+HLD)'), 'p_svhld')
  assert.equal(categoryColumn('pitcher', 'Strikeouts per Nine Innings (K/9)'), 'p_k/9')
  assert.equal(categoryColumn('pitcher', 'Strikeout to Walk Ratio (K/BB)'), 'p_k/bb')
  assert.equal(categoryColumn('pitcher', 'Outs (OUT)'), 'p_outs')
  assert.equal(categoryColumn('pitcher', 'Innings Pitched (IP)'), 'p_ip')
  assert.equal(categoryColumn('pitcher', 'Walks Per Nine Innings (BB/9)'), 'p_bb/9')
  assert.equal(categoryColumn('pitcher', '(Walks + Hits)/ Innings Pitched (WHIP)'), 'p_whip')
})

test('百分位：平均恰為 0.5、平手取平均名次、越低越好反向', () => {
  const items = [{ key: 'a', value: 1 }, { key: 'b', value: 2 }, { key: 'c', value: 2 }, { key: 'd', value: 10 }]
  const high = groupPercentiles(items, false)
  assert.equal(high.get('a'), 0)
  assert.equal(high.get('d'), 1)
  assert.equal(high.get('b'), high.get('c'))
  near(mean([...high.values()]), 0.5, 1e-12)
  const low = groupPercentiles(items, true)
  assert.equal(low.get('a'), 1)
  assert.equal(low.get('d'), 0)
  assert.equal(groupPercentiles([{ key: 'x', value: 5 }], false).get('x'), 0.5)
})

test('實力分與聯盟強度：issue 例子（近 4 週平均 P 0.60 → 520；2 人盟只採信 1/3）', () => {
  near(skillPoints(0.6, 4), 520, 1e-9)
  assert.equal(skillPoints(0.5, 7), 500)
  near(skillPoints(0.6, 1), 500 + (1 / 5) * 0.1 * 400, 1e-9)
  const big = leagueStrength([520, 520], 10)
  near(big.lsi, 500 + (10 / 14) * 20, 1e-9)
  const small = leagueStrength([520, 520], 2)
  near(small.lsi, 500 + (2 / 6) * 20, 1e-9)
  assert.ok(small.multiplier < big.multiplier)
  assert.equal(leagueStrength([900], 100).multiplier, 1.25) // 上限 ±25%
  assert.equal(leagueStrength([], 6).multiplier, 1)
})

test('analyze／render：小資料不當機、測試盟被排除、守恆成立', () => {
  const cats = ['Home Runs (HR)', 'Runs (R)', 'Runs Batted In (RBI)']
  const pitch = ['Wins (W)', 'Earned Run Average (ERA)']
  const leagues = [
    { league_id: 'L1', scoring_type: 'Head-to-Head', batter_cats: cats, pitcher_cats: pitch, members: 4, status: 'finished', archived: true, test: false, renewed_from: null, roster_positions: { C: 1, P: 2, BN: 2 } },
    { league_id: 'LT', scoring_type: 'Head-to-Head', batter_cats: cats, pitcher_cats: pitch, members: 2, status: 'finished', archived: true, test: true, renewed_from: null, roster_positions: { C: 1 } },
    { league_id: 'L2', scoring_type: 'Head-to-Head Fantasy Points', batter_cats: cats, pitcher_cats: pitch, members: 2, status: 'finished', archived: true, test: false, renewed_from: null, roster_positions: { C: 1 } },
  ]
  const mgrs = ['m1', 'm2', 'm3', 'm4']
  const matchups = []
  const weekly = []
  for (let w = 1; w <= 6; w++) {
    const end = `2026-05-${String(w * 7).padStart(2, '0')}`
    matchups.push({ id: `a${w}`, league_id: 'L1', week_number: w, week_type: 'regular_season', start_date: end, end_date: end, a: 'm1', b: 'm2', score_a: 3, score_b: 2, winner: 'm1', is_tie: false, tie_cats: 0 })
    matchups.push({ id: `b${w}`, league_id: 'L1', week_number: w, week_type: 'regular_season', start_date: end, end_date: end, a: 'm3', b: 'm4', score_a: 2, score_b: 3, winner: 'm4', is_tie: false, tie_cats: 0 })
    matchups.push({ id: `t${w}`, league_id: 'LT', week_number: w, week_type: 'regular_season', start_date: end, end_date: end, a: 'z1', b: 'z2', score_a: 5, score_b: 0, winner: 'z1', is_tie: false, tie_cats: 0 })
    matchups.push({ id: `f${w}`, league_id: 'L2', week_number: w, week_type: 'regular_season', start_date: end, end_date: end, a: 'f1', b: 'f2', score_a: 10, score_b: 9, winner: 'f1', is_tie: false, tie_cats: 0 })
    mgrs.forEach((m, i) => weekly.push({ league_id: 'L1', week_number: w, manager_id: m, week_type: 'regular_season', ws: `2026-05-${String(w * 7).padStart(2, '0')}`, b_pa: 20, p_outs: 9, b_hr: 4 - i + (w % 2), b_r: 5 + i, b_rbi: 6, p_w: 1, p_era: 3 + i * 0.5, b_ab: 18 }))
  }
  const a = analyze({ leagues, matchups, cats: new Map(), weekly })
  assert.equal(a.sections.a.testLeagues, 1)
  assert.equal(a.sections.a.realLeagues, 2)
  assert.equal(a.sections.d.matches, 6 * 3) // 測試盟的 6 場不算
  assert.equal(a.sections.d.players, 6)
  near(a.sections.d.sum, 500 * 6, 1e-9)
  assert.ok(a.sections.d.variants.filter((v) => v.name.startsWith('同批次')).every((v) => v.maxDiff === 0))
  const md = render(a, { generatedAt: '2026-12-28' })
  assert.match(md, /守恆檢查/)
  assert.match(md, /^# 積分系統乾跑報告/)
  assert.ok(!/z1|z2/.test(md), '報告不得出現玩家識別')
})

// ── 審查修正（#487）：One Win 只看勝負、缺統計列拆解、跨聯盟玩家週次彙總、報告不得有識別資訊 ──

const H2H = 'Head-to-Head'
const ONE_WIN = 'Head-to-Head One Win'
const FP = 'Head-to-Head Fantasy Points'
const league = (id, scoring_type, members = 2) => ({ league_id: id, scoring_type, batter_cats: ['Home Runs (HR)'], pitcher_cats: ['Wins (W)'], members, status: 'finished', archived: true, test: false, renewed_from: null, roster_positions: { C: 1 } })
const oneMatch = (leagueId, a, b, scoreA, scoreB, week = 1) => ({ id: `${leagueId}-${week}-${a}`, league_id: leagueId, week_number: week, week_type: 'regular_season', start_date: '2026-05-01', end_date: `2026-05-${String(week * 7).padStart(2, '0')}`, a, b, score_a: scoreA, score_b: scoreB, winner: scoreA > scoreB ? a : b, is_tie: false, tie_cats: 0 })

test('只有 Head-to-Head 用類別得分比例；One Win 與 Fantasy Points 只看勝負', () => {
  assert.equal(usesCategoryShare(H2H), true)
  assert.equal(usesCategoryShare(ONE_WIN), false)
  assert.equal(usesCategoryShare(FP), false)
  const m = { id: 'x', score_a: 3, score_b: 2, tie_cats: 0 }
  near(shareOf(league('L', H2H), m, new Map()), 0.6, 1e-12)
  assert.equal(shareOf(league('L', ONE_WIN), m, new Map()), null)
  assert.equal(shareOf(league('L', FP), m, new Map()), null)
  // 有每類別明細時也一樣：One Win 不吃明細
  const cats = new Map([['x', { a: 5, b: 1, tie: 0 }]])
  near(shareOf(league('L', H2H), m, cats), 5 / 6, 1e-12)
  assert.equal(shareOf(league('L', ONE_WIN), m, cats), null)
})

test('整合：同樣的 3:2 勝，One Win／Fantasy Points 只得勝負（518），Head-to-Head 含類別比例（513.68）', () => {
  const maxRating = (type) => analyze({ leagues: [league('L', type)], matchups: [oneMatch('L', 'a', 'b', 3, 2)], cats: new Map(), weekly: [] }).sections.d.qs[6]
  // 兩人都是新人：K = 36、E = 0.5 → 勝負分 36 × 0.5 = 18；Head-to-Head：S = 0.7 + 0.3 × 0.6 = 0.88 → 36 × 0.38 = 13.68
  near(maxRating(ONE_WIN), 518, 1e-9)
  near(maxRating(FP), 518, 1e-9)
  near(maxRating(H2H), 513.68, 1e-9)
})

test('整合：只有 One Win／Fantasy Points 時，「只看勝負」對照變體與主結果完全相同；有 Head-to-Head 時才不同', () => {
  const run = (types) => {
    const leagues = types.map((t, i) => league(`L${i}`, t))
    const matchups = types.map((_, i) => oneMatch(`L${i}`, `a${i}`, `b${i}`, 4, 1))
    return analyze({ leagues, matchups, cats: new Map(), weekly: [] }).sections.d.variants.find((v) => v.key === 'winLossOnly')
  }
  assert.equal(run([ONE_WIN, FP]).maxDiff, 0)
  assert.ok(run([ONE_WIN, H2H]).maxDiff > 1)
})

test('缺統計列拆解：任一方缺列／涉及整季沒有列的球隊／只是部分週次缺列／雙方都缺', () => {
  const leagues = [league('L', H2H, 6)]
  const week = (w) => `2026-05-${String(w * 7).padStart(2, '0')}`
  const matchups = []
  for (let w = 1; w <= 3; w++) {
    matchups.push(oneMatch('L', 'm1', 'm2', 3, 2, w), oneMatch('L', 'm3', 'm4', 3, 2, w), oneMatch('L', 'm5', 'm6', 3, 2, w))
  }
  const row = (m, w) => ({ league_id: 'L', week_number: w, manager_id: m, week_type: 'regular_season', ws: week(w), b_pa: 20, p_outs: 9, b_hr: 1, p_w: 1, b_ab: 18 })
  const weekly = []
  for (let w = 1; w <= 3; w++) {
    for (const m of ['m1', 'm2', 'm6']) weekly.push(row(m, w)) // 一直都有列
    if (w !== 2) weekly.push(row('m5', w)) // m5 只缺第 2 週（部分週次缺列）
    if (w !== 2) weekly.push(row('m3', w)) // m3 只缺第 2 週；m4 整季都沒有列
  }
  const d = analyze({ leagues, matchups, cats: new Map(), weekly }).sections.d
  assert.equal(d.matches, 9)
  assert.equal(d.noRowMatches, 4) // m3-m4 三場（m4 從沒有列）＋ m5-m6 第 2 週
  assert.equal(d.neverInvolvedMatches, 3) // 涉及 m4
  assert.equal(d.partialOnlyMatches, 1) // m5 只缺一週
  assert.equal(d.bothMissingMatches, 1) // m3、m4 第 2 週都缺
  assert.equal(d.neverTeams, 1)
  assert.equal(d.noRowMatches, d.neverInvolvedMatches + d.partialOnlyMatches)
  const md = render(analyze({ leagues, matchups, cats: new Map(), weekly }), { generatedAt: '2026-12-28' })
  assert.match(md, /不足以直接證明玩家從未排過陣容/)
  assert.ok(!/穩贏/.test(md))
})

test('同一位玩家同週在多個聯盟：先依（玩家, 週起始日）彙總，再取近期與奇偶週', () => {
  const weeks = aggregateManagerWeeks([
    { ws: '2026-05-08', P: 0.6 },
    { ws: '2026-05-01', P: 0.5 },
    { ws: '2026-05-08', P: 0.4 }, // 同一週的第二個聯盟
  ])
  assert.deepEqual(weeks.map((w) => w.ws), ['2026-05-01', '2026-05-08'])
  near(weeks[1].P, 0.5, 1e-12)
  assert.equal(weeks[1].teams, 2)
  assert.equal(weeks[0].teams, 1)
})

test('奇偶週依日曆週別切分：同一週一定同組、相鄰週不同組，與資料列順序無關', () => {
  assert.equal(weekParity('2026-05-04'), weekParity('2026-05-04'))
  assert.notEqual(weekParity('2026-05-04'), weekParity('2026-05-11'))
  assert.equal(weekParity('2026-05-04'), weekParity('2026-05-18'))
  const forward = ['2026-05-04', '2026-05-11', '2026-05-18', '2026-05-25'].map(weekParity)
  const shuffled = ['2026-05-25', '2026-05-04', '2026-05-18', '2026-05-11'].map(weekParity)
  assert.deepEqual([shuffled[1], shuffled[3], shuffled[2], shuffled[0]], forward)
})

test('腳本、報告、測試不得出現聯盟名稱、email 或完整 uuid', () => {
  const files = ['scripts/rating-dryrun.mjs', 'scripts/lib/rating-dryrun-core.mjs', 'scripts/lib/rating-dryrun-report.mjs', 'docs/rating-dryrun-report.md', 'tests/dryrun-core.test.mjs']
  for (const f of files) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.ok(!/TEST\d{4}|SIM\d{4}/.test(text), `${f} 出現測試聯盟名稱`)
    assert.ok(!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text), `${f} 出現 email`)
    assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(text), `${f} 出現完整 uuid`)
  }
})
