import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  MIN_POOL, slotCounts, slotBand, teamsBand, categoryColumn, categoryUsage, pickStandard, olsResiduals, computeP, evaluate,
  groupPercentiles, weekParity, aggregateManagerWeeks, defaultQualifies, mean, std, pearson, spearman, snapTies, RESIDUAL_REL_TOL,
} from '../scripts/lib/rating-prelim-core.mjs'
import { analyze, render } from '../scripts/lib/rating-prelim-report.mjs'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`)

test('slotCounts：BN／Minor 不算先發，打擊與投手分開', () => {
  const s = slotCounts({ C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, LF: 1, CF: 1, RF: 1, OF: 0, CI: 0, MI: 0, Util: 2, SP: 3, RP: 2, P: 3, BN: 3, Minor: 1 })
  assert.deepEqual(s, { batter: 10, pitcher: 8, total: 18 })
  assert.deepEqual(slotCounts(null), { batter: 0, pitcher: 0, total: 0 })
  assert.equal(slotBand(16), 'S')
  assert.equal(slotBand(18), 'M')
  assert.equal(slotBand(19), 'L')
  assert.equal(teamsBand(4), 'T4')
  assert.equal(teamsBand(6), 'T6')
  assert.equal(teamsBand(8), 'T7+')
})

test('categoryColumn：類別文字對應週統計欄位', () => {
  assert.equal(categoryColumn('batter', 'Home Runs (HR)'), 'b_hr')
  assert.equal(categoryColumn('batter', 'On-base + Slugging Percentage (OPS)'), 'b_ops')
  assert.equal(categoryColumn('pitcher', 'Saves + Holds (SV+HLD)'), 'p_svhld')
  assert.equal(categoryColumn('pitcher', 'Strikeouts per Nine Innings (K/9)'), 'p_k/9')
  assert.equal(categoryColumn('pitcher', 'Innings Pitched (IP)'), 'p_ip')
})

test('categoryUsage／pickStandard：依使用聯盟數排序，每邊取前 N，沒有的欄位不算', () => {
  const leagues = [
    { batter_cats: ['Home Runs (HR)', 'Runs (R)'], pitcher_cats: ['Wins (W)'] },
    { batter_cats: ['Home Runs (HR)', 'Runs (R)', 'Batting Average (AVG)'], pitcher_cats: ['Wins (W)', 'Strikeouts (K)'] },
    { batter_cats: ['Home Runs (HR)'], pitcher_cats: ['Strikeouts (K)', 'Earned Run Average (ERA)'] },
  ]
  const available = new Set(['b_hr', 'b_r', 'b_avg', 'p_w', 'p_k'])
  const u = categoryUsage(leagues, available)
  assert.deepEqual(u.map((x) => [x.col, x.leagues]), [['b_hr', 3], ['b_r', 2], ['p_k', 2], ['p_w', 2], ['b_avg', 1]])
  assert.deepEqual(pickStandard(u, 2), { batter: ['b_hr', 'b_r'], pitcher: ['p_k', 'p_w'] })
})

test('olsResiduals：完全線性的資料殘差為 0；有雜訊時殘差與預測變數無關', () => {
  const x = [[1, 2], [2, 1], [3, 5], [4, 3], [5, 8], [6, 2]]
  const y = x.map(([a, b]) => 3 + 2 * a - 1.5 * b)
  olsResiduals(x, y).forEach((r) => close(r, 0, 1e-6))
  const noisy = y.map((v, i) => v + [0.5, -0.4, 0.3, -0.2, 0.1, -0.3][i])
  const res = olsResiduals(x, noisy)
  close(mean(res), 0, 1e-6)
  close(pearson(res, x.map((r) => r[0])), 0, 1e-6)
  close(pearson(res, x.map((r) => r[1])), 0, 1e-6)
})

test('groupPercentiles：平均恰為 0.5，越低越好會反向', () => {
  const items = [1, 2, 3, 4, 5].map((v, i) => ({ key: i, value: v }))
  close(mean([...groupPercentiles(items, false).values()]), 0.5)
  assert.equal(groupPercentiles(items, false).get(4), 1)
  assert.equal(groupPercentiles(items, true).get(4), 0)
})

test('weekParity／aggregateManagerWeeks：同一週同組；同週多隊平均', () => {
  assert.equal(weekParity('2026-04-06'), weekParity('2026-04-06'))
  assert.notEqual(weekParity('2026-04-06'), weekParity('2026-04-13'))
  const agg = aggregateManagerWeeks([{ ws: '2026-04-13', P: 0.4 }, { ws: '2026-04-06', P: 0.8 }, { ws: '2026-04-06', P: 0.6 }])
  assert.deepEqual(agg.map((a) => [a.ws, a.teams]), [['2026-04-06', 2], ['2026-04-13', 1]])
  close(agg[0].P, 0.7)
})

test('defaultQualifies：比率類才看打數／出局數', () => {
  assert.equal(defaultQualifies('b_avg', { b_ab: 0 }), false)
  assert.equal(defaultQualifies('b_avg', { b_ab: 3 }), true)
  assert.equal(defaultQualifies('p_era', { p_outs: 8 }, { minOuts: 9 }), false)
  assert.equal(defaultQualifies('p_k', { p_outs: 0 }), true)
})

// ── 合成資料：已知的「設定效應」要能被正確校正，且不傷害真實的玩家實力差 ──────────────
const mulberry = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
function synth({ weeks = 6, seed = 3, defs = [[10, 4], [12, 4], [14, 6], [16, 6], [18, 6], [20, 8], [22, 8], [24, 10]], slotEffect = 3, teamEffect = 2 } = {}) {
  const rnd = mulberry(seed)
  // 8 個聯盟：先發名額、隊數都不同；每支球隊成績 = 基準 + 設定效應 + 玩家實力 + 雜訊
  const leagues = defs.map(([slots, teams], i) => ({ league_id: `L${i}`, slots, teams }))
  const cfg = new Map(leagues.map((l) => [l.league_id, { slots: { batter: l.slots / 2, pitcher: l.slots / 2, total: l.slots }, teams: l.teams, type: 'Head-to-Head' }]))
  const skill = new Map()
  const tws = []
  let id = 0
  for (const l of leagues) {
    for (let m = 0; m < l.teams; m++) {
      const mgr = `M${l.league_id}-${m}`
      skill.set(mgr, (rnd() - 0.5) * 20)
      for (let w = 0; w < weeks; w++) {
        const ws = `2026-04-${String(6 + 7 * w).padStart(2, '0')}`
        const row = { b_pa: 30, p_outs: 60, b_ab: 25 }
        for (const col of ['b_hr', 'b_rbi', 'p_k', 'p_w']) row[col] = 20 + slotEffect * l.slots - teamEffect * l.teams + skill.get(mgr) + (rnd() - 0.5) * 8
        tws.push({ id: id++, league: l.league_id, mgr, ws, active: true, row })
      }
    }
  }
  return { leagues, cfg, tws, cols: ['b_hr', 'b_rbi', 'p_k', 'p_w'] }
}

test('computeP：不校正時聯盟平均 P 被設定推動，迴歸與分組後大幅降低', () => {
  const { cfg, tws, cols } = synth()
  const cfgOf = (l) => cfg.get(l)
  const corr = (method) => evaluate(tws, computeP(tws, cols, cfgOf, method).P, cfg, { permutations: 20 }).corr
  const none = corr('none')
  assert.ok(none.slotsTotal > 0.7, `不校正應有高相關：${none.slotsTotal}`)
  const reg = corr('regression')
  assert.ok(Math.abs(reg.slotsTotal) < 0.35 && Math.abs(reg.teams) < 0.35, JSON.stringify(reg))
  assert.ok(Math.abs(corr('groupSlotsTeams').slotsTotal) < Math.abs(none.slotsTotal))
})

test('computeP：只有聯盟隊數造成偏差時，迴歸與隊數分組要能修掉，單看先發名額修不掉', () => {
  const { cfg, tws, cols } = synth({ defs: [[16, 2], [16, 4], [16, 6], [16, 8], [16, 10], [16, 12]], slotEffect: 0, teamEffect: 4 })
  const corr = (method) => evaluate(tws, computeP(tws, cols, (l) => cfg.get(l), method).P, cfg, { permutations: 10 }).corr.teams
  assert.ok(corr('none') < -0.8, `不校正：${corr('none')}`)
  assert.ok(corr('groupSlots') < -0.8, '依先發格數分組處理不了隊數')
  assert.ok(Math.abs(corr('regression')) < 0.35, `迴歸：${corr('regression')}`)
  // 隊數分三段（≤4、5–6、≥7）比較粗，段內的差異修不掉，但一定比不校正好
  assert.ok(corr('groupSlotsTeams') > corr('none') + 0.2, `分組：${corr('groupSlotsTeams')}`)
})

test('computeP：池內平均恰為 0.5；人數不足的池視為中性', () => {
  const { cfg, tws, cols } = synth()
  const r = computeP(tws, cols, (l) => cfg.get(l), 'none')
  close(mean([...r.P.values()]), 0.5, 1e-9)
  // 只留 4 隊 → 小於 MIN_POOL，全部中性
  const few = tws.filter((t) => t.ws === tws[0].ws).slice(0, MIN_POOL - 1)
  const r2 = computeP(few, cols, (l) => cfg.get(l), 'none')
  assert.equal(r2.neutral, r2.evals)
  assert.ok([...r2.P.values()].every((p) => p === 0.5))
})

test('computeP：除以名額只動累積型成績，比率類不除', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: i, league: i < 6 ? 'A' : 'B', mgr: `m${i}`, ws: '2026-04-06', active: true, row: { b_pa: 10, b_ab: 10, p_outs: 9, b_hr: i + 1, b_avg: (i + 1) / 100 } }))
  const cfg = new Map([['A', { slots: { batter: 10, pitcher: 5, total: 15 }, teams: 6 }], ['B', { slots: { batter: 20, pitcher: 5, total: 25 }, teams: 6 }]])
  const ps = computeP(rows, ['b_hr'], (l) => cfg.get(l), 'perSlot').P
  const ps0 = computeP(rows, ['b_hr'], (l) => cfg.get(l), 'none').P
  // 不校正時 B 聯盟（名額多、成績高）全面勝過 A；除以名額後 A 的最高者（6/10 = 0.6）勝過 B 的最低者（7/20 = 0.35）
  assert.ok(ps0.get(6) > ps0.get(5))
  assert.ok(ps.get(5) > ps.get(6))
  const rate = computeP(rows, ['b_avg'], (l) => cfg.get(l), 'perSlot').P
  const rate0 = computeP(rows, ['b_avg'], (l) => cfg.get(l), 'none').P
  for (const [k, v] of rate0) close(rate.get(k), v)
})

test('evaluate：同一份資料結果可重現；信度反映玩家實力', () => {
  const { cfg, tws, cols } = synth()
  const P = computeP(tws, cols, (l) => cfg.get(l), 'regression').P
  const a = evaluate(tws, P, cfg, { permutations: 30 })
  const b = evaluate(tws, P, cfg, { permutations: 30 })
  assert.deepEqual(a, b)
  assert.ok(a.reliability > 0.7, `玩家實力是穩定的，信度應高：${a.reliability}`)
  assert.ok(a.reliabilityWithin > 0.5)
  assert.ok(a.nullSd > 0 && a.leagueMeanSd >= 0)
  assert.equal(a.leagues, 8)
})

// ── 迴歸殘差的數值容差（PR #488 審查必修 1） ───────────────────────────────
test('snapTies：差距 ≤ 容差的值併成同一值（群內平均），差距較大的不動，順序不變', () => {
  assert.deepEqual(snapTies([], 1e-6), [])
  assert.deepEqual(snapTies([5], 1e-6), [5])
  const out = snapTies([3, 1e-10, -1e-10, 0.5, 3 + 4e-7], 1e-6)
  close(out[1], 0, 1e-12)
  close(out[2], 0, 1e-12)
  assert.equal(out[1], out[2])
  assert.equal(out[0], out[4]) // 3 與 3 + 4e-7 併成同一個值
  assert.equal(out[3], 0.5)
  // 差距剛好比容差大的不併
  const apart = snapTies([0, 2e-6], 1e-6)
  assert.deepEqual(apart, [0, 2e-6])
})

// 8 隊、隊數相同；成績完全由先發名額決定（名額 8 → 1、名額 10 → 3），校正後應全部視為相同
const exactRows = (n = 8) => Array.from({ length: n }, (_, i) => {
  const slots = i < n / 2 ? 8 : 10
  return { id: i, league: i < n / 2 ? 'A' : 'B', mgr: `m${i}`, ws: '2026-04-06', active: true, row: { b_pa: 10, b_ab: 10, b_hr: slots - 7 } }
})
const exactCfg = new Map([['A', { slots: { batter: 8, pitcher: 5, total: 13 }, teams: 4 }], ['B', { slots: { batter: 10, pitcher: 5, total: 15 }, teams: 4 }]])

test('olsResiduals：完全線性時殘差只是浮點雜訊，但不是精確 0（這就是需要容差的原因）', () => {
  const rows = exactRows()
  const res = olsResiduals(rows.map((r) => [r.league === 'A' ? 8 : 10, 4]), rows.map((r) => r.row.b_hr))
  assert.ok(res.every((r) => Math.abs(r) < 1e-6))
  assert.ok(res.some((r) => r !== 0), '若這裡全部是精確 0，容差就沒有被考驗到')
  assert.ok(new Set(res).size > 1, '殘差正負不同，沒有容差時排名會被放大成明顯差距')
})

test('computeP 迴歸：成績完全由先發名額決定（審查者的 8 隊例子）→ 校正後全部平手，P 全為 0.5', () => {
  const { P } = computeP(exactRows(), ['b_hr'], (l) => exactCfg.get(l), 'regression')
  assert.equal(P.size, 8)
  for (const p of P.values()) assert.equal(p, 0.5)
})

test('computeP 迴歸：先發名額與隊數完全共線時，仍然全部平手', () => {
  // 三種設定的 (名額, 隊數) 為 (8,4)、(10,5)、(12,6)：隊數 = 名額 / 2，完全共線；成績是名額的線性函數
  const cfgs = [[8, 4], [10, 5], [12, 6]]
  const rows = []
  cfgs.forEach(([slots], li) => { for (let k = 0; k < 4; k++) rows.push({ id: rows.length, league: `L${li}`, mgr: `m${rows.length}`, ws: '2026-04-06', active: true, row: { b_pa: 10, b_ab: 10, b_hr: 2 * slots - 3 } }) })
  const cfg = new Map(cfgs.map(([slots, teams], li) => [`L${li}`, { slots: { batter: slots, pitcher: 5, total: slots + 5 }, teams }]))
  const { P } = computeP(rows, ['b_hr'], (l) => cfg.get(l), 'regression')
  for (const p of P.values()) assert.equal(p, 0.5)
})

test('computeP 迴歸：全員成績相同（殘差全相同）→ 全部 0.5', () => {
  const rows = exactRows().map((r) => ({ ...r, row: { ...r.row, b_hr: 4 } }))
  const { P } = computeP(rows, ['b_hr'], (l) => exactCfg.get(l), 'regression')
  for (const p of P.values()) assert.equal(p, 0.5)
})

test('computeP 迴歸：容差不會把真正有差的殘差抹平（差距遠大於容差時名次照舊）', () => {
  // 在完全線性的資料上加上每隊不同的小差距（1e-3，約為容差 1e-6 × 尺度 的 100 倍以上）
  const rows = exactRows(16).map((r, i) => ({ ...r, row: { ...r.row, b_hr: r.row.b_hr + (i % 8) * 1e-3 } }))
  const cfg = new Map([['A', exactCfg.get('A')], ['B', exactCfg.get('B')]])
  const { P } = computeP(rows, ['b_hr'], (l) => cfg.get(l), 'regression')
  assert.ok(new Set([...P.values()]).size >= 8, '不同的小差距要有不同的名次')
  const offs = rows.map((_, i) => (i % 8) * 1e-3)
  assert.ok(spearman(rows.map((r) => P.get(r.id)), offs) > 0.9)
  // 反過來，雜訊等級（1e-9）的差距要被視為平手
  const noise = exactRows(16).map((r, i) => ({ ...r, row: { ...r.row, b_hr: r.row.b_hr + (i % 8) * 1e-9 } }))
  const q = computeP(noise, ['b_hr'], (l) => cfg.get(l), 'regression').P
  for (const p of q.values()) assert.equal(p, 0.5)
})

test('容差常數：遠大於 ridge 浮點雜訊、遠小於比率類成績的最小真實差距', () => {
  assert.ok(RESIDUAL_REL_TOL >= 1e-8 && RESIDUAL_REL_TOL <= 1e-4)
  // 打擊率：分母至多約 150 打數，任兩個不同的比值至少差 1/(150×150)
  assert.ok(1 / (150 * 150) > RESIDUAL_REL_TOL * 10)
})

// ── 備案 SQL：平手取平均名次（PR #488 審查必修 2） ────────────────────────────
// 報告備案的公式：(rank() - 1 + (同值筆數 - 1) / 2.0) / (池內人數 - 1)，越低越好的類別排序方向相反。
// 這裡用同樣的算式從「最小名次」與「同值筆數」算出百分位，必須與 groupPercentiles 完全一致（並確認 percent_rank() 不同）。
function sqlStylePercentiles(values, lowerBetter) {
  const goodness = values.map((v) => (lowerBetter ? -v : v))
  const n = values.length
  if (n === 1) return [0.5]
  return goodness.map((g) => {
    const rank = 1 + goodness.filter((h) => h < g).length // rank() over (order by goodness)
    const ties = goodness.filter((h) => h === g).length // count(*) over (partition by goodness)
    return (rank - 1 + (ties - 1) / 2) / (n - 1)
  })
}
const percentRankStyle = (values) => values.map((v) => values.filter((h) => h < v).length / (values.length - 1)) // percent_rank()

test('備案 SQL 公式（平均名次）與 groupPercentiles 一致；percent_rank() 在平手時不同', () => {
  const ex = [0, 0, 1, 2, 3, 4, 5, 6]
  const js = groupPercentiles(ex.map((value, key) => ({ key, value })), false)
  close(js.get(0), 0.5 / 7, 1e-12)
  const sql = sqlStylePercentiles(ex, false)
  ex.forEach((_, i) => close(sql[i], js.get(i), 1e-12))
  assert.equal(percentRankStyle(ex)[0], 0, 'percent_rank() 的前兩筆是 0，與平均名次不同')
  // 隨機池（含大量平手、越低越好）逐筆比對
  let seed = 11
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  for (let t = 0; t < 200; t++) {
    const n = 2 + Math.floor(rnd() * 30)
    const values = Array.from({ length: n }, () => Math.floor(rnd() * 6))
    for (const lower of [false, true]) {
      const jsP = groupPercentiles(values.map((value, key) => ({ key, value })), lower)
      sqlStylePercentiles(values, lower).forEach((p, i) => close(p, jsP.get(i), 1e-12))
    }
  }
})

test('報告備案：改用平均名次公式、保留小池中性與越低越好反向，不再建議 percent_rank()', () => {
  const doc = fs.readFileSync(new URL('../docs/rating-prelim-report.md', import.meta.url), 'utf8')
  assert.match(doc, /平均名次/)
  assert.match(doc, /count\(\*\) over \(partition by/)
  assert.match(doc, /case when lower_is_better then -value/)
  assert.ok(doc.includes('(r - 1 + (ties - 1) / 2.0) / (n - 1)'), '備案要用平均名次公式')
  assert.doesNotMatch(doc, /percent_rank\(\) over/, '備案不能用 percent_rank() 算百分位（平手時與平均名次不同）')
  assert.ok(doc.includes('小於 ' + MIN_POOL) || doc.includes('< ' + MIN_POOL), '備案要保留池內人數不足時視為中性')
  assert.doesNotMatch(doc, /只用 SQL 的視窗函式就能做（`percent_rank()/)
})

// ── 置換雜訊基準（PR #488 審查建議 4） ───────────────────────────────────────
test('evaluate 雜訊基準：依球隊整體打散，保留同一球隊跨週相關，比逐週打散的基準大', () => {
  const { cfg, tws, cols } = synth({ weeks: 8, slotEffect: 0, teamEffect: 0 })
  const P = computeP(tws, cols, (l) => cfg.get(l), 'none').P
  const a = evaluate(tws, P, cfg, { permutations: 100 })
  // 逐週打散（舊做法）的期望：各聯盟的球隊週數 n，聯盟平均 P 的標準差約為 std(P)/sqrt(n)
  const allP = tws.map((t) => P.get(t.id))
  const perLeague = tws.length / a.leagues
  const iid = std(allP) / Math.sqrt(perLeague)
  assert.ok(a.nullSd > iid * 1.3, `球隊整體打散的基準 ${a.nullSd} 應明顯大於逐週打散 ${iid}`)
  // 可重現
  assert.equal(evaluate(tws, P, cfg, { permutations: 100 }).nullSd, a.nullSd)
})

// ── 報告 ───────────────────────────────────────────────────────
function fakeData() {
  const { leagues, tws } = synth({ weeks: 4 })
  const L = leagues.map((l, i) => ({
    league_id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`, scoring_type: i % 3 === 0 ? 'Head-to-Head Fantasy Points' : 'Head-to-Head', members: l.teams, test: false,
    batter_cats: ['Home Runs (HR)', 'Runs Batted In (RBI)'], pitcher_cats: ['Strikeouts (K)', 'Wins (W)'],
    roster_positions: { C: 1, '1B': 1, SP: l.slots - 2, BN: 3, Minor: 1 },
  }))
  const idOf = new Map(leagues.map((l, i) => [l.league_id, L[i].league_id]))
  const weekly = tws.map((t) => ({ league_id: idOf.get(t.league), manager_id: `bbbbbbbb-0000-4000-8000-${t.mgr.replace(/\D/g, '').padStart(12, '0')}`, week_type: 'regular_season', ws: t.ws, ...t.row }))
  L.push({ league_id: 'cccccccc-0000-4000-8000-000000000000', scoring_type: 'Head-to-Head', members: 4, test: true, batter_cats: [], pitcher_cats: [], roster_positions: {} })
  return { leagues: L, weekly }
}

test('analyze／render：排除測試盟、固定章節、不含任何識別字串', () => {
  const data = fakeData()
  const a = analyze(data)
  assert.equal(a.counts.test, 1)
  assert.equal(a.counts.real, 8)
  assert.deepEqual(a.standard.batter, ['b_hr', 'b_rbi'])
  assert.equal(a.methods.length, 5)
  const md = render(a, { generatedAt: '2026-12-28' })
  for (const h of ['## 1.', '## 2.', '## 3.', '## 4.', '## 5.']) assert.ok(md.includes(h), h)
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(md), '報告不得出現 uuid')
  assert.ok(!/@/.test(md), '報告不得出現 email')
  assert.ok(!/league_id|manager_id/.test(md))
})

test('腳本只讀：唯讀交易＋rollback，沒有任何寫入語句', () => {
  const src = fs.readFileSync(new URL('../scripts/rating-prelim-checks.mjs', import.meta.url), 'utf8')
  assert.match(src, /begin read only/)
  assert.match(src, /rollback/)
  assert.doesNotMatch(src, /\b(insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+(table|view|function)|alter\s+table|truncate|create\s+(table|function|view))\b/i)
  // 不印出連線字串
  assert.doesNotMatch(src, /console\.(log|error)\([^)]*SUPABASE_DB_URL\s*[,)]/)
})
