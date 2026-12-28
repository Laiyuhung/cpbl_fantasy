import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  MIN_POOL, slotCounts, slotBand, teamsBand, categoryColumn, categoryUsage, pickStandard, olsResiduals, computeP, evaluate,
  groupPercentiles, weekParity, aggregateManagerWeeks, defaultQualifies, mean, pearson, spearman,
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
