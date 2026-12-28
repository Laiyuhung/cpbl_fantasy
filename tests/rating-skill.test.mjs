import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STANDARD_CATEGORIES,
  OBSERVED_RANGE,
  SKILL_DEFAULTS,
  startingSlots,
  snapTies,
  olsFit,
  olsResiduals,
  percentiles,
  teamKey,
  computeWeeklyP,
  computeSkillScores,
  skillProvider,
} from '../src/lib/shared/ratingSkill.js'
import { skillScore } from '../src/lib/shared/rating.js'
import { computeP, defaultQualifies } from '../scripts/lib/rating-prelim-core.mjs'
import { aggregateManagerWeeks, skillPoints } from '../scripts/lib/rating-dryrun-core.mjs'

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} 期望 ${b}，實際 ${a}`)

// 固定種子的亂數，測試可重現
const mulberry32 = (seed) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const WEEKS = ['2027-03-29', '2027-04-05', '2027-04-12', '2027-04-19', '2027-04-26', '2027-05-03']
const COLS = [...STANDARD_CATEGORIES.batter, ...STANDARD_CATEGORIES.pitcher]

// 一個球隊週的全部標準類別欄位都有值（等於 0.5 的位置由池內排名決定）
const stat = (over = {}) => ({
  b_pa: 30, b_ab: 25, b_hr: 2, b_rbi: 6, b_sb: 1, b_avg: 0.26, b_r: 5,
  p_outs: 30, p_k: 12, p_w: 1, p_era: 3.5, p_whip: 1.2, p_qs: 1,
  ...over,
})

// 假資料：多個聯盟、每週多個球隊週；一部分玩家同時在兩個聯盟；有不活躍、比率類不夠格、缺值、字串數字
function build(seed) {
  const rand = mulberry32(seed)
  const sizes = [2, 4, 6, 8, 10, 6, 8, 10, 4, 6, 8, 10, 6, 8]
  const leagues = sizes.map((size, i) => ({
    id: `L${i + 1}`,
    size,
    bat: 6 + Math.floor(rand() * 12), // 6～17
    pit: 3 + Math.floor(rand() * 9), // 3～11
  }))
  const members = new Map()
  let nextMgr = 1
  for (const l of leagues) {
    const ms = []
    for (let k = 0; k < l.size; k++) {
      // 約 25% 的名額由既有玩家（跨聯盟）擔任，但同一聯盟內不重複
      const pool = [...members.keys()].filter((m) => !ms.includes(m))
      if (pool.length > 0 && rand() < 0.25) ms.push(pool[Math.floor(rand() * pool.length)])
      else ms.push(`M${nextMgr++}`)
    }
    for (const m of ms) members.set(m, true)
    l.members = ms
  }
  const teamWeeks = []
  const tws = []
  const cfgOf = (league) => {
    const l = leagues.find((x) => x.id === league)
    return { slots: { batter: l.bat, pitcher: l.pit, total: l.bat + l.pit }, teams: l.size }
  }
  for (const ws of WEEKS) {
    for (const l of leagues) {
      for (const m of l.members) {
        const r = rand()
        let stats
        if (r < 0.05) stats = { b_pa: 0, b_ab: 0, p_outs: 0 } // 不活躍
        else {
          stats = {
            b_pa: l.bat * 4 + 3,
            b_ab: r < 0.1 ? 5 : l.bat * 4, // 少數打數不夠格
            b_hr: Math.round(l.bat * 0.3 + rand() * 3),
            b_rbi: Math.round(l.bat * 0.8 + rand() * 6),
            b_sb: Math.floor(rand() * 4),
            b_r: Math.round(l.bat * 0.8 + rand() * 5),
            b_avg: Math.round((0.2 + rand() * 0.1) * 1000) / 1000,
            p_outs: r < 0.14 ? 6 : Math.round(l.pit * 5 + rand() * 10), // 少數出局不夠格
            p_k: Math.round(l.pit * 2 + rand() * 6),
            p_w: Math.floor(rand() * 3),
            p_qs: Math.floor(rand() * 3),
            p_era: Math.round((2 + rand() * 4) * 100) / 100,
            p_whip: Math.round((1 + rand() * 0.8) * 100) / 100,
          }
          if (rand() < 0.03) stats.b_avg = null // 缺值
          if (rand() < 0.2) stats.b_hr = String(stats.b_hr) // 字串數字（PostgREST numeric）
        }
        teamWeeks.push({
          manager_id: m,
          league_id: l.id,
          week_start: ws,
          stats,
          startingSlots: { bat: l.bat, pit: l.pit },
          leagueSize: l.size,
        })
        tws.push({
          id: `${l.id}|${m}|${ws}`,
          league: l.id,
          mgr: m,
          ws,
          active: Number(stats.b_pa) > 0 || Number(stats.p_outs) > 0,
          row: stats,
        })
      }
    }
  }
  return { teamWeeks, tws, cfgOf }
}

// 一組各自獨立聯盟的球隊週（每隊一個聯盟，同週同隊數），方便精準控制池
function pool(n, make, { week = WEEKS[0], leagueSize = 6, bat = 9, pit = 6 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    manager_id: `m${i}`,
    league_id: `l${i}`,
    week_start: week,
    stats: make(i),
    startingSlots: { bat, pit },
    leagueSize,
  }))
}

// ─────────────────────────────────────────────────────────────
test('與 #488 prelim 腳本交叉驗證：球隊週 P、玩家週 P 逐筆一致（容許 1e-9）', () => {
  for (const seed of [1, 7, 2027]) {
    const { teamWeeks, tws, cfgOf } = build(seed)
    const ref = computeP(tws, COLS, cfgOf, 'regression', (col, row) => defaultQualifies(col, row, { minAb: 10, minOuts: 9 }))
    const mine = computeWeeklyP(teamWeeks)
    assert.equal(mine.teamP.size, ref.P.size, `seed ${seed}：有 P 的球隊週數`)
    for (const [id, p] of ref.P) {
      assert.ok(mine.teamP.has(id), `seed ${seed}：缺 ${id}`)
      near(mine.teamP.get(id), p, 1e-9, `seed ${seed} ${id}`)
    }
    assert.equal(mine.stats.neutral, ref.neutral, `seed ${seed}：中性評分數`)
    assert.equal(mine.stats.evals, ref.evals, `seed ${seed}：評分總數`)
    assert.equal(mine.outOfRange.length, 0, '資料都在觀測範圍內，不該命中護欄')

    // 玩家週 P 與乾跑的 aggregateManagerWeeks 一致
    const byMgr = new Map()
    for (const t of tws) {
      if (!ref.P.has(t.id)) continue
      if (!byMgr.has(t.mgr)) byMgr.set(t.mgr, [])
      byMgr.get(t.mgr).push({ ws: t.ws, P: ref.P.get(t.id) })
    }
    for (const [mgr, weeks] of byMgr) {
      const agg = aggregateManagerWeeks(weeks)
      const got = mine.managerWeeks.get(mgr)
      assert.equal(got.length, agg.length)
      agg.forEach((a, i) => {
        assert.equal(got[i].week_start, a.ws)
        assert.equal(got[i].teams, a.teams)
        near(got[i].P, a.P, 1e-9)
      })
    }

    // 實力分與乾跑的 skillPoints（近 4 週平均 P 往 0.5 收縮）一致
    const skills = computeSkillScores({ managerWeeks: mine.managerWeeks, asOfWeek: WEEKS[WEEKS.length - 1] })
    for (const [mgr, weeks] of mine.managerWeeks) {
      const last = weeks.slice(-4)
      const avg = last.reduce((s, w) => s + w.P, 0) / last.length
      near(skills.get(mgr).skill, skillPoints(avg, last.length), 1e-9, `seed ${seed} ${mgr} 實力分`)
      assert.equal(skills.get(mgr).weeks, last.length)
    }
  }
})

test('輸入順序不影響結果（逐位元相同）', () => {
  const { teamWeeks } = build(11)
  const a = computeWeeklyP(teamWeeks)
  const shuffled = [...teamWeeks].sort((x, y) => (mulberry32(teamKey(x).length * 31 + x.manager_id.length)() < 0.5 ? -1 : 1))
  const b = computeWeeklyP(shuffled.reverse())
  assert.equal(b.teamP.size, a.teamP.size)
  for (const [k, v] of a.teamP) assert.equal(b.teamP.get(k), v, k)
})

test('審查者例子：8 隊成績完全由先發名額決定（線性）→ 校正後全部平手，P 全為 0.5', () => {
  // 名額 8 成績 1、名額 10 成績 3：y = slot − 7；聯盟隊數相同
  const tw = pool(8, (i) => ({ b_pa: 10, b_hr: i < 4 ? 1 : 3 }), { bat: 8 }).map((t, i) => ({
    ...t,
    startingSlots: { bat: i < 4 ? 8 : 10, pit: 6 },
  }))
  const r = computeWeeklyP(tw)
  for (const p of r.teamP.values()) near(p, 0.5, 1e-12)
  // 沒有容差時，ridge 的 1e-10 殘差會被排名放大成假差距（這就是容差存在的理由）
  const raw = computeWeeklyP(tw, { residualRelTol: 0 })
  const spread = Math.max(...raw.teamP.values()) - Math.min(...raw.teamP.values())
  assert.ok(spread > 0.01, `沒有容差時應出現假差距，實際 ${spread}`)
})

test('共線性（先發名額與隊數成比例）與全員相同：P 全為 0.5，不爆', () => {
  // 先發名額 = 隊數 + 4，成績 = 2 × 名額 + 1
  const sizes = [2, 4, 6, 8, 10, 4, 6, 8]
  const tw = sizes.map((size, i) => ({
    manager_id: `m${i}`,
    league_id: `l${i}`,
    week_start: WEEKS[0],
    stats: { b_pa: 10, b_hr: 2 * (size + 4) + 1 },
    startingSlots: { bat: size + 4, pit: 6 },
    leagueSize: size,
  }))
  const r = computeWeeklyP(tw)
  for (const p of r.teamP.values()) {
    assert.ok(Number.isFinite(p))
    near(p, 0.5, 1e-9)
  }
  const same = computeWeeklyP(pool(9, () => stat()))
  for (const p of same.teamP.values()) near(p, 0.5, 1e-12)
})

test('容差不會抹平真實差距：成績差 1 的球隊仍然排得出名次', () => {
  // 全部設定相同，成績 1..8：殘差 = 成績 − 平均，差距遠大於容差
  const tw = pool(8, (i) => ({ b_pa: 10, b_hr: i + 1 }))
  const r = computeWeeklyP(tw)
  const ps = tw.map((t) => r.teamP.get(teamKey(t)))
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i] > ps[i - 1], '成績越高 P 越高')
  // 打擊 5 類中只有 b_hr 有值（其餘中性 0.5）：P = (0.5 × 9 + 百分位) / 10；最高分的百分位是 1
  near(ps[7], (0.5 * 9 + 1) / 10, 1e-9)
  near(ps[0], (0.5 * 9 + 0) / 10, 1e-9)
})

test('平手取平均名次（不是 percent_rank）：[0,0,1,2,3,4,5,6] 前兩筆是 0.0714', () => {
  const p = percentiles([0, 0, 1, 2, 3, 4, 5, 6])
  near(p[0], 0.5 / 7, 1e-12)
  near(p[1], 0.5 / 7, 1e-12)
  near(p[7], 1, 1e-12)
  near(p.reduce((s, v) => s + v, 0) / p.length, 0.5, 1e-12, '池內平均恰為 0.5')
  assert.notEqual(p[0], 0, 'percent_rank() 會給 0')
  assert.deepEqual(percentiles([5]), [0.5])
  assert.deepEqual(percentiles([]), [])
})

test('越低越好：p_era 低的球隊 P 高（其他類別中性）', () => {
  const tw = pool(8, (i) => ({ p_outs: 30, p_era: 2 + i }))
  const r = computeWeeklyP(tw)
  const ps = tw.map((t) => r.teamP.get(teamKey(t)))
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i] < ps[i - 1], 'ERA 越高 P 越低')
  near(ps[0], (0.5 * 9 + 1) / 10, 1e-9)
  // p_hr 也是越低越好（自訂類別）；b_hr 越高越好
  const hr = computeWeeklyP(pool(8, (i) => ({ b_pa: 5, b_hr: i })), { categories: { batter: ['b_hr'], pitcher: [] } })
  const bad = computeWeeklyP(pool(8, (i) => ({ p_outs: 9, p_hr: i })), { categories: { batter: [], pitcher: ['p_hr'] } })
  assert.ok([...hr.teamP.values()].some((p) => p === 1))
  const ph = pool(8, (i) => ({ p_outs: 9, p_hr: i })).map((t) => bad.teamP.get(teamKey(t)))
  assert.ok(ph[0] > ph[7])
})

test('池內不足 8 人視為中性（整個池）', () => {
  const tw = pool(7, (i) => ({ b_pa: 10, b_hr: i }))
  const r = computeWeeklyP(tw)
  for (const p of r.teamP.values()) assert.equal(p, 0.5)
  assert.ok(r.stats.smallPools > 0)
  const ok = computeWeeklyP(pool(8, (i) => ({ b_pa: 10, b_hr: i })))
  assert.ok([...ok.teamP.values()].some((p) => p !== 0.5))
  // 不同週不會湊成同一個池
  const split = pool(8, (i) => ({ b_pa: 10, b_hr: i })).map((t, i) => ({ ...t, week_start: WEEKS[i % 2] }))
  for (const p of computeWeeklyP(split).teamP.values()) assert.equal(p, 0.5)
  // 自訂 minPool
  const small = computeWeeklyP(pool(4, (i) => ({ b_pa: 10, b_hr: i })), { minPool: 4 })
  assert.ok([...small.teamP.values()].some((p) => p !== 0.5))
})

test('比率類門檻：打數 < 10、出局 < 9 視為中性，達標才排名；不夠格的人不影響別人的池', () => {
  const mk = (ab) => pool(9, (i) => ({ b_pa: 20, b_ab: i === 8 ? ab : 20, b_avg: 0.2 + i * 0.01 }))
  const low = mk(9)
  const r = computeWeeklyP(low)
  assert.equal(r.teamP.get(teamKey(low[8])), 0.5, '打數 9 不夠格 → 中性')
  const hi = mk(10)
  const r2 = computeWeeklyP(hi)
  assert.ok(r2.teamP.get(teamKey(hi[8])) > 0.5, '打數 10 達標 → 排名最高')
  // 自訂門檻
  assert.ok(computeWeeklyP(low, { minAb: 9 }).teamP.get(teamKey(low[8])) > 0.5)
  // 投手：出局 8 不夠格、9 達標（p_era 越低越好；這隊 ERA 最低）
  const pit = (outs) => pool(9, (i) => ({ p_outs: i === 0 ? outs : 30, p_era: 1 + i, p_whip: 1 + i * 0.1 }))
  const p8 = pit(8)
  const p9 = pit(9)
  assert.equal(computeWeeklyP(p8).teamP.get(teamKey(p8[0])), 0.5, '出局 8 不夠格 → era、whip 都中性（其餘類別沒有資料）')
  assert.ok(computeWeeklyP(p9).teamP.get(teamKey(p9[0])) > 0.5)
  // 累積型（b_hr）沒有門檻：打數 0 也排名（只要活躍）
  const cnt = pool(8, (i) => ({ b_pa: 1, b_ab: 0, b_hr: i }))
  assert.ok(computeWeeklyP(cnt).teamP.get(teamKey(cnt[7])) > 0.5)
})

test('缺值／非數字略過、視為中性；字串數字照常', () => {
  const tw = pool(9, (i) => ({ b_pa: 10, b_hr: i === 0 ? null : String(i) }))
  const r = computeWeeklyP(tw)
  assert.equal(r.teamP.get(teamKey(tw[0])), 0.5)
  assert.ok(r.teamP.get(teamKey(tw[8])) > 0.5)
  const nan = pool(9, (i) => ({ b_pa: 10, b_hr: i === 0 ? 'abc' : i }))
  assert.equal(computeWeeklyP(nan).teamP.get(teamKey(nan[0])), 0.5)
})

test('不活躍（b_pa 與 p_outs 都是 0）的球隊週沒有 P，也不進池；active 可明確指定', () => {
  const tw = pool(9, (i) => (i === 0 ? { b_pa: 0, p_outs: 0, b_hr: 99 } : { b_pa: 10, b_hr: i }))
  const r = computeWeeklyP(tw)
  assert.equal(r.teamP.has(teamKey(tw[0])), false)
  assert.equal(r.managerWeeks.has('m0'), false)
  assert.equal(r.stats.activeTeamWeeks, 8)
  // 99 轟的不活躍球隊若進池，別人的名次會被擠掉；沒有它時 8 人池排名是 0..1
  assert.equal(r.teamP.get(teamKey(tw[8])), (0.5 * 9 + 1) / 10)
  const forced = computeWeeklyP(tw.map((t, i) => (i === 0 ? { ...t, active: true } : t)))
  assert.equal(forced.teamP.has(teamKey(tw[0])), true)
})

// ─────────────────────────────────────────────────────────────
// #493 設定護欄：範圍內不變、1.5 倍以內外插、超出 1.5 倍視為中性
test('設定護欄（#493）：範圍內不變；1.5 倍以內不夾、直接外插；超出 1.5 倍視為中性，並回報動作與命中聯盟數', () => {
  const stats = (i) => ({ b_pa: 10, b_hr: 3 + (i % 3), p_outs: 30, p_k: 10 + i })
  const run = (cfg) => computeWeeklyP(pool(8, stats, cfg))
  const entry = (r, field) => r.outOfRange.find((x) => x.league_id === 'l0' && x.field === field)

  const inside = run({ leagueSize: 10, bat: 17, pit: 11 })
  assert.equal(inside.outOfRange.length, 0)
  assert.deepEqual(inside.stats.outOfRangeLeagues, { extrapolated: 0, neutral: 0 })

  // 邊界：打擊先發 4～25.5（6 ÷ 1.5、17 × 1.5）、投手先發 2～16.5、隊數 4/3～15
  for (const [field, key, lowOk, lowBad, highOk, highBad] of [
    ['batterSlots', 'bat', 4, 3.9, 25.5, 25.6],
    ['pitcherSlots', 'pit', 2, 1.9, 16.5, 16.6],
    ['teams', 'leagueSize', 4 / 3, 1.3, 15, 15.1],
  ]) {
    const base = { leagueSize: 6, bat: 9, pit: 6 }
    for (const [value, action] of [[lowOk, 'extrapolated'], [lowBad, 'neutral'], [highOk, 'extrapolated'], [highBad, 'neutral']]) {
      const r = run({ ...base, [key]: value })
      const e = entry(r, field)
      assert.ok(e, `${field}=${value} 應命中護欄`)
      assert.equal(e.action, action, `${field}=${value}`)
      assert.equal(e.value, value)
      assert.deepEqual(e.range, field === 'batterSlots' ? [6, 17] : field === 'pitcherSlots' ? [3, 11] : [2, 10])
      assert.equal(r.stats.outOfRangeLeagues[action], 8, `8 個各自獨立的聯盟都命中（${field}=${value}）`)
    }
  }

  // 同一聯盟的多個欄位：只要有一個是 neutral，該聯盟就算 neutral；每個聯盟只算一次
  const both = run({ leagueSize: 12, bat: 30, pit: 6 })
  assert.deepEqual(both.stats.outOfRangeLeagues, { extrapolated: 0, neutral: 8 })
  assert.deepEqual(both.outOfRange.filter((x) => x.league_id === 'l0').map((x) => [x.field, x.action]), [['batterSlots', 'neutral'], ['teams', 'extrapolated']])

  // 範圍與倍數都可覆寫
  assert.equal(run({ leagueSize: 12, bat: 20, pit: 14 }).outOfRange.every((x) => x.action === 'extrapolated'), true)
  const wide = computeWeeklyP(pool(8, stats, { leagueSize: 12, bat: 20, pit: 14 }), { range: { batterSlots: [6, 30], pitcherSlots: [3, 30], teams: [2, 30] } })
  assert.equal(wide.outOfRange.length, 0)
  const strict = computeWeeklyP(pool(8, stats, { leagueSize: 12, bat: 20, pit: 14 }), { extrapolateFactor: 1 })
  assert.ok(strict.outOfRange.every((x) => x.action === 'neutral'))

  // 同聯盟同欄位跨週只列一次，取離範圍最遠的值
  const w0 = pool(8, stats, { leagueSize: 6, bat: 20, pit: 6, week: WEEKS[0] })
  const w1 = pool(8, stats, { leagueSize: 6, bat: 24, pit: 6, week: WEEKS[1] })
  const twice = computeWeeklyP([...w0, ...w1])
  const bats = twice.outOfRange.filter((x) => x.league_id === 'l0' && x.field === 'batterSlots')
  assert.equal(bats.length, 1)
  assert.equal(bats[0].value, 24)
})

test('設定護欄（#493）：超出範圍的 neutral 該邊類別 P 恰為 0.5，且不進別人的池；整隊 neutral 的週不佔實力分名額', () => {
  const stats = (i) => ({ b_pa: 10, b_ab: 30, b_hr: i, b_rbi: i * 2, b_sb: i, b_r: i * 2 })
  const normal = pool(8, stats, { leagueSize: 8, bat: 12 })
  const huge = pool(8, stats, { leagueSize: 8, bat: 40 }).map((t, i) => ({ ...t, manager_id: `h${i}`, league_id: `H${i}` }))
  const withHuge = computeWeeklyP([...normal, ...huge])
  for (const t of huge) {
    assert.equal(withHuge.teamP.get(teamKey(t)), 0.5, '超過 1.5 倍：打擊類別中性，投手類別沒有資料也是中性')
    assert.equal(withHuge.managerWeeks.has(t.manager_id), false, '所有類別都中性 → 沒有資訊，不進玩家週 P')
  }
  assert.equal(withHuge.stats.uninformativeTeamWeeks, 8)
  // 巨大聯盟不進池，所以不影響 normal 的 P
  const alone = computeWeeklyP(normal)
  for (const t of normal) near(withHuge.teamP.get(teamKey(t)), alone.teamP.get(teamKey(t)), 1e-12)
})

test('設定護欄（#493）：issue 的合成資料——名額特別多的聯盟，外插後平均 P 近 0.5；夾住則偏高；超出 1.5 倍視為中性', () => {
  const rand = mulberry32(493)
  const normalBat = [8, 10, 12, 14, 16, 9]
  const make = (leagueId, bat, weekIdx) =>
    Array.from({ length: 8 }, (_, k) => ({
      manager_id: `${leagueId}-m${k}`,
      league_id: leagueId,
      week_start: WEEKS[weekIdx],
      // 累積型成績隨打擊先發名額放大；投手端所有聯盟相同
      stats: {
        b_pa: bat * 4, b_ab: bat * 3.5, b_hr: bat * 0.8 + rand() * 4, b_rbi: bat * 2.4 + rand() * 8, b_sb: bat * 0.5 + rand() * 3, b_avg: 0.25 + rand() * 0.02, b_r: bat * 2.6 + rand() * 8,
        p_outs: 60, p_k: 18 + rand() * 6, p_w: 2 + rand() * 2, p_era: 3.5 + rand(), p_whip: 1.2 + rand() * 0.2, p_qs: 1 + rand() * 2,
      },
      startingSlots: { bat, pit: 6 },
      leagueSize: 8,
    }))
  const meanP = (r, leagueId) => {
    const vals = [...r.teamP].filter(([k]) => k.startsWith(`${leagueId}|`)).map(([, v]) => v)
    return vals.reduce((s, v) => s + v, 0) / vals.length
  }
  const run = (bigBat, opts) => {
    const tws = []
    for (let w = 0; w < 4; w++) {
      normalBat.forEach((bat, i) => tws.push(...make(`N${i}`, bat, w)))
      tws.push(...make('BIG', bigBat, w))
    }
    return computeWeeklyP(tws, opts)
  }
  const inRange = run(17)
  assert.ok(Math.abs(meanP(inRange, 'BIG') - 0.5) < 0.06, `邊界 17：${meanP(inRange, 'BIG')}`)
  const at24 = run(24)
  assert.equal(at24.outOfRange.find((x) => x.league_id === 'BIG').action, 'extrapolated')
  assert.ok(Math.abs(meanP(at24, 'BIG') - 0.5) < 0.06, `名額 24 外插：${meanP(at24, 'BIG')}`)
  // 舊做法（夾在 17、成績不動）會讓這個聯盟的平均 P 偏高約 0.16～0.17：上面的斷言就是在鎖住「不夾」
  // 名額 30 超過 25.5：打擊類別中性。五個打擊類別都是 0.5，投手類別與別人一樣，所以平均 P 近 0.5
  const at30 = run(30)
  assert.equal(at30.outOfRange.find((x) => x.league_id === 'BIG').action, 'neutral')
  assert.ok(Math.abs(meanP(at30, 'BIG') - 0.5) < 0.06, `名額 30 中性：${meanP(at30, 'BIG')}`)
  // 倍數放寬到 2 倍時 30 也外插，平均 P 仍近 0.5
  const wide = run(30, { extrapolateFactor: 2 })
  assert.equal(wide.outOfRange.find((x) => x.league_id === 'BIG').action, 'extrapolated')
  assert.ok(Math.abs(meanP(wide, 'BIG') - 0.5) < 0.06, `名額 30 放寬外插：${meanP(wide, 'BIG')}`)
})

test('外插不影響別人的校正：只用範圍內的球隊擬合直線，外插的球隊用它預測', () => {
  // 完全線性 y = 2x + 1：x 範圍內擬合後，範圍外的 x = 24 預測值也要吻合（殘差 0）
  const xs = [[8, 8], [10, 8], [12, 8], [14, 8], [16, 8], [9, 8], [11, 8], [13, 8]]
  const ys = xs.map(([x]) => 2 * x + 1)
  const model = olsFit(xs, ys)
  near(model.predict([24, 8]), 49, 1e-6)
  const res = olsResiduals(xs, ys)
  for (const r of res) near(r, 0, 1e-6)
})

test('外插的球隊不參與擬合：範圍內的球隊完全線性時，即使有外插的離群值，範圍內球隊的校正殘差仍全為 0（P 完全相同）', () => {
  const bats = [8, 9, 10, 11, 12, 13, 14, 15, 24, 24, 24, 24] // 前 8 隊在範圍內、後 4 隊（名額 24）外插
  const tws = pool(12, (i) => ({ b_pa: 10, b_hr: bats[i] < 20 ? 2 * bats[i] + 1 : 100 }), { leagueSize: 8, bat: 9 }).map((t, i) => ({ ...t, startingSlots: { bat: bats[i], pit: 6 } }))
  const r = computeWeeklyP(tws)
  const inRange = tws.slice(0, 8).map((t) => r.teamP.get(teamKey(t)))
  for (const p of inRange) near(p, inRange[0], 1e-9, '範圍內的球隊殘差都是 0，P 應該完全相同')
  assert.equal(r.outOfRange.filter((x) => x.action === 'extrapolated').length, 4)
})

// ─────────────────────────────────────────────────────────────
test('中性週（#493）：隊數未知或池不足而整隊中性的週，不進玩家週 P，不佔最近 4 週的名額；teamP 仍有 0.5', () => {
  const mk = (week, brokenFirst) =>
    pool(9, (i) => ({ b_pa: 10, b_ab: 30, b_hr: i, b_rbi: i * 2, b_sb: i, b_r: i, p_outs: 30, p_k: i, p_w: i, p_qs: i }), { week }).map((t, i) =>
      i === 0 && brokenFirst ? { ...t, leagueSize: undefined } : t,
    )
  const tws = [...mk(WEEKS[0], true), ...mk(WEEKS[1], false), ...mk(WEEKS[2], false), ...mk(WEEKS[3], false), ...mk(WEEKS[4], false)]
  const r = computeWeeklyP(tws)
  const m0 = r.managerWeeks.get('m0')
  assert.deepEqual(m0.map((w) => w.week_start), [WEEKS[1], WEEKS[2], WEEKS[3], WEEKS[4]], '第一週整隊中性，不進玩家週 P')
  assert.equal(r.teamP.get(teamKey(tws[0])), 0.5)
  assert.equal(r.stats.uninformativeTeamWeeks, 1)
  // 近 4 週都是真實資料（沒有被中性週佔名額）
  const asOf = computeSkillScores({ managerWeeks: r.managerWeeks, asOfWeek: WEEKS[4] })
  assert.equal(asOf.get('m0').weeks, 4)
  // 部分類別有資訊、部分中性的球隊週仍然算數
  const partial = computeWeeklyP(pool(9, (i) => ({ b_pa: 10, b_ab: 30, b_hr: i }), { week: WEEKS[0] }))
  assert.equal(partial.managerWeeks.get('m3').length, 1)
  assert.equal(partial.stats.uninformativeTeamWeeks, 0)
  // 池不足 8 人：所有類別都中性 → 整隊沒有資訊
  const small = computeWeeklyP(pool(7, (i) => ({ b_pa: 10, b_ab: 30, b_hr: i, p_outs: 30, p_k: i })))
  assert.equal(small.managerWeeks.size, 0)
  assert.equal(small.stats.uninformativeTeamWeeks, 7)
})

test('實力分視窗（#493）：太久沒打不採信；seasonStart 重設賽季；asOfDate 排除還沒打完的週', () => {
  const week = (ws, P, we) => ({ week_start: ws, week_end: we ?? null, P, teams: 1 })
  const mw = new Map([
    ['recent', [week('2027-04-19', 0.8)]],
    ['prior', [week('2026-12-28', 0.9), week('2027-03-29', 0.5)]],
    ['onlyPrior', [week('2026-12-28', 0.9)]],
    ['partial', [week('2027-04-05', 0.6, '2027-04-11'), week('2027-04-12', 0.2, '2027-04-18')]],
  ])
  // 太久沒打：最後一週距 asOfWeek 恰好 8 週還算，9 週不算
  assert.ok(computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-06-14' }).has('recent'))
  assert.equal(computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-06-21' }).has('recent'), false)
  assert.ok(computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-06-21' }, { maxStaleWeeks: null }).has('recent'), 'null 關閉')
  assert.ok(computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-06-21' }, { maxStaleWeeks: Infinity }).has('recent'), 'Infinity 關閉')
  assert.ok(computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-06-21' }, { maxStaleWeeks: 9 }).has('recent'))
  assert.equal(SKILL_DEFAULTS.maxStaleWeeks, 8)
  // 賽季邊界：上一季的週不採信
  const noSeason = computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-03-29' })
  assert.equal(noSeason.get('prior').weeks, 2)
  const season = computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-03-29', seasonStart: '2027-01-01' })
  assert.equal(season.get('prior').weeks, 1)
  near(season.get('prior').skill, skillScore({ weeklyPercentiles: [0.5] }), 1e-12)
  assert.equal(season.has('onlyPrior'), false, '只有上一季資料的人沒有實力分')
  // asOfDate：週結束日晚於它的不採信
  const mid = computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-04-14', asOfDate: '2027-04-14' })
  assert.equal(mid.get('partial').weeks, 1)
  near(mid.get('partial').skill, skillScore({ weeklyPercentiles: [0.6] }), 1e-12)
  const done = computeSkillScores({ managerWeeks: mw, asOfWeek: '2027-04-18', asOfDate: '2027-04-18' })
  assert.equal(done.get('partial').weeks, 2)
})

test('skillProvider：每個結算日算一次；以結算日當 asOfWeek 與 asOfDate；leagueMembers 原樣帶出', () => {
  const week = (ws, we, P) => ({ week_start: ws, week_end: we, P, teams: 1 })
  const managerWeeks = new Map([['A', [week('2027-04-05', '2027-04-11', 0.8), week('2027-04-12', '2027-04-18', 0.2)]]])
  const members = new Map([['L1', ['A']]])
  const sp = skillProvider({ managerWeeks, leagueMembers: members })
  assert.equal(sp.leagueMembers, members)
  const a = sp.at('2027-04-11')
  assert.equal(sp.at('2027-04-11'), a, '同一個結算日回同一個 Map')
  near(a.get('A'), skillScore({ weeklyPercentiles: [0.8] }), 1e-12)
  near(sp.at('2027-04-14').get('A'), skillScore({ weeklyPercentiles: [0.8] }), 1e-12) // 第二週還沒打完
  near(sp.at('2027-04-18').get('A'), skillScore({ weeklyPercentiles: [0.8, 0.2] }), 1e-12)
  assert.equal(sp.at('2027-03-01').has('A'), false)
})

test('設定資料不合法（隊數不是數字、名額 0 或缺）：該隊該邊類別視為中性，不爆', () => {
  const base = (i) => ({ b_pa: 10, b_hr: i, p_outs: 30, p_k: i })
  const noTeams = pool(9, base).map((t, i) => (i === 0 ? { ...t, leagueSize: undefined } : t))
  const r = computeWeeklyP(noTeams)
  assert.equal(r.teamP.get(teamKey(noTeams[0])), 0.5, '隊數未知 → 全中性')
  const noBat = pool(9, base).map((t, i) => (i === 0 ? { ...t, startingSlots: { bat: 0, pit: 6 } } : t))
  const r2 = computeWeeklyP(noBat)
  assert.ok(Number.isFinite(r2.teamP.get(teamKey(noBat[0]))))
  // 打擊類別因名額無效而中性，投手類別 p_k = 0 在池內最低
  near(r2.teamP.get(teamKey(noBat[0])), (0.5 * 5 + 0.5 * 4 + 0) / 10, 1e-9)
})

test('跨聯盟玩家同週：先對各球隊 P 平均，teams 記數', () => {
  const tw = [
    ...pool(8, (i) => ({ b_pa: 10, b_hr: i })),
    // m0 同週另有第二個聯盟的球隊
    ...pool(8, (i) => ({ b_pa: 10, b_hr: i + 100 })).map((t, i) => ({ ...t, manager_id: i === 0 ? 'm0' : `x${i}`, league_id: `k${i}` })),
  ]
  const r = computeWeeklyP(tw)
  const a = r.teamP.get('l0|m0|' + WEEKS[0])
  const b = r.teamP.get('k0|m0|' + WEEKS[0])
  assert.notEqual(a, b)
  const w = r.managerWeeks.get('m0')
  assert.equal(w.length, 1)
  assert.equal(w[0].teams, 2)
  near(w[0].P, (a + b) / 2, 1e-12)
  // 玩家週序列依週由舊到新
  const multi = [...pool(8, (i) => ({ b_pa: 10, b_hr: i }), { week: WEEKS[2] }), ...pool(8, (i) => ({ b_pa: 10, b_hr: i }), { week: WEEKS[0] })]
  assert.deepEqual(computeWeeklyP(multi).managerWeeks.get('m3').map((x) => x.week_start), [WEEKS[0], WEEKS[2]])
})

test('不同計分方式放進同一個池：scoringType 被忽略', () => {
  const tw = pool(8, (i) => ({ b_pa: 10, b_hr: i }))
  const a = computeWeeklyP(tw)
  const b = computeWeeklyP(tw.map((t, i) => ({ ...t, scoringType: ['Head-to-Head', 'One Win', 'Fantasy Points'][i % 3] })))
  for (const [k, v] of a.teamP) assert.equal(b.teamP.get(k), v)
})

test('輸入檢查：缺欄位、重複球隊週會丟錯', () => {
  assert.throws(() => computeWeeklyP([{ league_id: 'l', week_start: WEEKS[0], stats: {} }]), TypeError)
  assert.throws(() => computeWeeklyP([{ manager_id: 'm', league_id: 'l', stats: {} }]), TypeError)
  const t = pool(1, () => stat())[0]
  assert.throws(() => computeWeeklyP([t, { ...t }]), RangeError)
  assert.equal(computeWeeklyP([]).teamP.size, 0)
})

test('實力分：n = 0 不在結果裡、新人幾乎 500、少量週往 500 收縮、視窗只取最近 4 週', () => {
  const mw = new Map([
    ['one', [{ week_start: WEEKS[0], P: 0.9, teams: 1 }]],
    ['avg', [{ week_start: WEEKS[0], P: 0.5, teams: 1 }]],
    ['six', WEEKS.map((w, i) => ({ week_start: w, P: [0.1, 0.2, 0.6, 0.6, 0.6, 0.6][i], teams: 1 }))],
    ['late', [{ week_start: WEEKS[5], P: 0.9, teams: 1 }]],
  ])
  const s = computeSkillScores({ managerWeeks: mw, asOfWeek: WEEKS[0] })
  assert.equal(s.has('late'), false, 'asOfWeek 之後才有資料的玩家沒有實力分（呼叫端視為 500）')
  assert.equal(skillScore({ weeklyPercentiles: [] }), 500, 'n = 0 等於 500')
  near(s.get('one').skill, 500 + (0.5 + (1 / 5) * 0.4 - 0.5) * 400, 1e-9) // 532
  near(s.get('one').skill, 532, 1e-9)
  assert.equal(s.get('avg').skill, 500, '平均表現的新人剛好 500')
  assert.equal(s.get('one').weeks, 1)
  // 六週資料，asOf 最後一週：只取最近 4 週（都是 0.6）
  const all = computeSkillScores({ managerWeeks: mw, asOfWeek: WEEKS[5] })
  near(all.get('six').skill, skillScore({ weeklyPercentiles: [0.6, 0.6, 0.6, 0.6] }), 1e-12)
  assert.equal(all.get('six').weeks, 4)
  assert.equal(all.get('six').lastWeek, WEEKS[5])
  // asOf 在中間：近 4 週含當週，之後的週不算
  const mid = computeSkillScores({ managerWeeks: mw, asOfWeek: WEEKS[3] })
  near(mid.get('six').skill, skillScore({ weeklyPercentiles: [0.1, 0.2, 0.6, 0.6] }), 1e-12)
  // 可覆寫視窗
  const w2 = computeSkillScores({ managerWeeks: mw, asOfWeek: WEEKS[5] }, { skillWindow: 2 })
  assert.equal(w2.get('six').weeks, 2)
  assert.throws(() => computeSkillScores({ managerWeeks: mw }), TypeError)
})

test('startingSlots：BN／Minor／IL 不算先發', () => {
  assert.deepEqual(startingSlots({ C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: 3, Util: 2, SP: 2, RP: 2, P: 3, BN: 4, Minor: 2, IL: 1 }), { bat: 10, pit: 7 })
  assert.deepEqual(startingSlots(null), { bat: 0, pit: 0 })
})

test('snapTies：容差分群取平均、保持原順序；容差 0 不合併；鏈狀資料併成一群', () => {
  assert.deepEqual(snapTies([3, 1, 2], 0), [3, 1, 2])
  const out = snapTies([1, 1 + 1e-12, 5, 1 - 1e-12], 1e-9)
  near(out[0], out[1], 0)
  near(out[1], out[3], 0)
  assert.equal(out[2], 5)
  // A–B、B–C 都在容差內、A–C 超出：併成一群（單連結），取平均
  const chain = snapTies([0, 1, 2], 1)
  assert.deepEqual(chain, [1, 1, 1])
  assert.deepEqual(snapTies([], 1), [])
})

test('olsResiduals：完全線性時殘差趨近 0；共線性不產生 NaN', () => {
  const x = [[1, 2], [2, 4], [3, 6], [4, 8], [5, 10]]
  const res = olsResiduals(x, [3, 5, 7, 9, 11])
  for (const r of res) assert.ok(Math.abs(r) < 1e-6)
  assert.ok(res.every(Number.isFinite))
  const resid = olsResiduals([[1], [2], [3], [4]], [2, 4, 5, 9])
  near(resid.reduce((s, v) => s + v, 0), 0, 1e-9, '殘差總和為 0')
})

test('預設值與常數', () => {
  assert.deepEqual([...STANDARD_CATEGORIES.batter], ['b_hr', 'b_rbi', 'b_sb', 'b_avg', 'b_r'])
  assert.deepEqual([...STANDARD_CATEGORIES.pitcher], ['p_k', 'p_w', 'p_era', 'p_whip', 'p_qs'])
  assert.equal(SKILL_DEFAULTS.minAb, 10)
  assert.equal(SKILL_DEFAULTS.minOuts, 9)
  assert.equal(SKILL_DEFAULTS.minPool, 8)
  assert.deepEqual([...OBSERVED_RANGE.batterSlots], [6, 17])
  assert.deepEqual([...OBSERVED_RANGE.pitcherSlots], [3, 11])
  assert.deepEqual([...OBSERVED_RANGE.teams], [2, 10])
  assert.equal(SKILL_DEFAULTS.extrapolateFactor, 1.5)
  assert.equal(SKILL_DEFAULTS.maxStaleWeeks, 8)
})

test('#499-1：skillProvider 與直接呼叫一致——最後資料週距 8 週整還算、9 週不算，結算日是週幾都一樣', () => {
  const managerWeeks = new Map([['A', [{ week_start: '2027-04-05', week_end: '2027-04-11', P: 0.8, teams: 1 }]]])
  const sp = skillProvider({ managerWeeks, leagueMembers: new Map() })
  // 2027-04-05（週一）+ 8 週 = 05-31（週一），那一週的週日是 06-06；06-07（週一）起是第 9 週
  for (const day of ['2027-05-31', '2027-06-02', '2027-06-06']) {
    assert.ok(sp.at(day).has('A'), `provider ${day}`)
    assert.ok(computeSkillScores({ managerWeeks, asOfWeek: day, asOfDate: day }).has('A'), `直接呼叫 ${day}`)
  }
  for (const day of ['2027-06-07', '2027-06-13']) {
    assert.equal(sp.at(day).has('A'), false, `provider ${day}`)
    assert.equal(computeSkillScores({ managerWeeks, asOfWeek: day, asOfDate: day }).has('A'), false, `直接呼叫 ${day}`)
  }
  // 最後資料週不是週一（短週、週中開始）也用日曆週比較
  const odd = new Map([['B', [{ week_start: '2027-04-08', week_end: '2027-04-11', P: 0.6, teams: 1 }]]])
  assert.ok(computeSkillScores({ managerWeeks: odd, asOfWeek: '2027-06-06', asOfDate: '2027-06-06' }).has('B'))
  assert.equal(computeSkillScores({ managerWeeks: odd, asOfWeek: '2027-06-07', asOfDate: '2027-06-07' }).has('B'), false)
})

test('#499-3：球隊週沒給 week_end 時用 week_start + 6 天推算，asOfDate 一定排除還沒打完的週', () => {
  const mk = (week) => pool(8, (i) => ({ b_pa: 10, b_hr: i }), { week })
  const r = computeWeeklyP([...mk(WEEKS[1]), ...mk(WEEKS[2])])
  assert.deepEqual(r.managerWeeks.get('m3').map((w) => w.week_end), ['2027-04-11', '2027-04-18'])
  const mid = computeSkillScores({ managerWeeks: r.managerWeeks, asOfWeek: '2027-04-14', asOfDate: '2027-04-14' })
  assert.equal(mid.get('m3').weeks, 1, '第二週還沒打完（週結束日 04-18），不採信')
  const done = computeSkillScores({ managerWeeks: r.managerWeeks, asOfWeek: '2027-04-18', asOfDate: '2027-04-18' })
  assert.equal(done.get('m3').weeks, 2)
  // 有給 week_end 的以給的為準；同週多個聯盟時取最晚的週結束日
  const given = computeWeeklyP(mk(WEEKS[1]).map((t, i) => ({ ...t, week_end: i === 0 ? '2027-04-13' : '2027-04-11' })))
  assert.equal(given.managerWeeks.get('m0')[0].week_end, '2027-04-13')
})
