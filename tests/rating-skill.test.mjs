import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STANDARD_CATEGORIES,
  OBSERVED_RANGE,
  SKILL_DEFAULTS,
  startingSlots,
  snapTies,
  olsResiduals,
  percentiles,
  teamKey,
  computeWeeklyP,
  computeSkillScores,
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

test('設定護欄：超出觀測範圍的名額與隊數夾在邊界內，並回報命中的聯盟', () => {
  const stats = (i) => ({ b_pa: 10, b_hr: 3 + (i % 3), p_outs: 30, p_k: 10 + i })
  const inRange = pool(8, stats, { leagueSize: 10, bat: 17, pit: 11 })
  const outRange = pool(8, stats, { leagueSize: 12, bat: 20, pit: 14 })
  const a = computeWeeklyP(inRange)
  const b = computeWeeklyP(outRange)
  inRange.forEach((t, i) => near(a.teamP.get(teamKey(t)), b.teamP.get(teamKey(outRange[i])), 1e-12, `第 ${i} 隊`))
  assert.equal(a.outOfRange.length, 0)
  const fields = new Set(b.outOfRange.filter((x) => x.league_id === 'l0').map((x) => x.field))
  assert.deepEqual([...fields].sort(), ['batterSlots', 'pitcherSlots', 'teams'])
  const teams = b.outOfRange.find((x) => x.league_id === 'l0' && x.field === 'teams')
  assert.equal(teams.value, 12)
  assert.equal(teams.clamped, 10)
  // 太小也夾住；跨週同聯盟同欄位只列一次
  const lowest = [...pool(8, stats, { leagueSize: 1, bat: 2, pit: 1 }), ...pool(8, stats, { leagueSize: 1, bat: 2, pit: 1, week: WEEKS[1] })]
  const c = computeWeeklyP(lowest)
  assert.equal(c.outOfRange.filter((x) => x.league_id === 'l0' && x.field === 'teams').length, 1)
  assert.equal(c.outOfRange.find((x) => x.field === 'batterSlots').clamped, OBSERVED_RANGE.batterSlots[0])
  // 範圍常數可覆寫
  const wide = computeWeeklyP(outRange, { range: { batterSlots: [6, 30], pitcherSlots: [3, 30], teams: [2, 30] } })
  assert.equal(wide.outOfRange.length, 0)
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
})
