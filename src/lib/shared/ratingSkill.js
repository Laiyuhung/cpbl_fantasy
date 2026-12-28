// 週表現 P 與實力分（issue #484 PR 4a）的純函式：不碰資料庫、不讀時間，輸入什麼就算什麼。
//
// 這是 PR 4 前置確認（#488，docs/rating-prelim-report.md）採用方案的正式版：
//   - 用「全站統一的標準類別」量測，所有計分方式（Head-to-Head／One Win／Fantasy Points）的球隊放進同一個池；
//   - 每週每類別做迴歸校正（成績 ~ 該邊先發名額 ＋ 聯盟隊數），取殘差；
//   - 殘差先做數值容差分群（snapTies），再取「平手取平均名次」的百分位；
//   - 球隊週 P ＝ 各標準類別百分位的平均；玩家週 P ＝ 同玩家同週所有球隊週 P 的平均；
//   - 玩家實力分 ＝ 近 4 週 P 交給 rating.js 的 skillScore（收縮公式只在 rating.js 有一份）。
//
// 與 scripts/lib/rating-prelim-core.mjs 的對應（tests/rating-skill.test.mjs 用同一組假資料交叉驗證，差距 ≤ 1e-9）：
//   - 活躍判定相同：b_pa > 0 或 p_outs > 0；不活躍的球隊週沒有 P，也不進任何池。
//   - 比率類（b_avg、p_era、p_whip…）沒有資格（打數 < minAb、出局 < minOuts）的球隊週：不進迴歸、不排名，該類別視為中性 0.5。
//   - 成績缺值（非有限數字）同樣略過、視為中性。
//   - 池（同週同類別的所有活躍且有資格的球隊週）不足 minPool（8）人，整個池視為中性。
//   - 迴歸對所有類別一律做（含比率類），預測變數＝該類別所屬邊的先發名額（打擊類別用打者名額、投手類別用投手名額）＋聯盟隊數。
//
// 與 prelim 腳本的差異（都是正式版才需要的）：
//   - 設定護欄（見 OBSERVED_RANGE）：預測變數超出已觀測範圍時夾在邊界值內。
//   - 池內的球隊週先依 id 排序再擬合，結果與輸入順序無關（浮點加總也一致）。
//   - 輸入是呼叫端（PR 4b）能直接從資料庫讀到的形狀，輸出帶出護欄命中的聯盟，方便寫進 cron_business_runs 觀測。

import { RATING_DEFAULTS, skillScore } from './rating.js'

// ── 常數 ────────────────────────────────────────────────────
// 標準類別（#488 依 57 種聯盟類別設定中各類別的使用次數，打擊與投手各取前 5 個；三種計分方式的資料可得率都是 100%）
export const STANDARD_CATEGORIES = Object.freeze({
  batter: Object.freeze(['b_hr', 'b_rbi', 'b_sb', 'b_avg', 'b_r']),
  pitcher: Object.freeze(['p_k', 'p_w', 'p_era', 'p_whip', 'p_qs']),
})

// 越低越好的類別（與 update_matchup_scores 的 _lower_is_better 相同）
export const LOWER_IS_BETTER = Object.freeze(
  new Set([
    'p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa',
    'b_k', 'b_cs', 'b_gidp', 'b_e',
  ]),
)

// 比率類：沒有打數／出局數時沒有意義，需達門檻才算數（未達標視為中性）
export const BATTER_RATE_COLS = Object.freeze(new Set(['b_avg', 'b_obp', 'b_slg', 'b_ops']))
export const PITCHER_RATE_COLS = Object.freeze(
  new Set(['p_era', 'p_whip', 'p_k/9', 'p_bb/9', 'p_h/9', 'p_k/bb', 'p_win%', 'p_obpa']),
)

// 先發名額：roster_positions 裡這些位置算先發，BN／Minor／IL 不算
export const BATTER_SLOT_KEYS = Object.freeze(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'OF', 'CI', 'MI', 'Util'])
export const PITCHER_SLOT_KEYS = Object.freeze(['SP', 'RP', 'P'])

// 已觀測範圍（2026 賽季，排除測試盟，見 docs/rating-prelim-report.md）：打擊先發名額 6～17、投手先發名額 3～11、
// 聯盟隊數 2／4／6／8／10（以成員數計）。
// 護欄決定：預測變數超出範圍時「夾在邊界值內」再校正（成績本身不動），不視為中性。
// 理由：線性模型在範圍外沒有資料佐證，夾在邊界等於「用最接近、已驗證的設定校正」，聯盟仍有一個合理的 P；
// 視為中性會讓整個聯盟的玩家實力分等於 500、錨點完全失效，而夾住只在極端設定才偏、偏的方向也有限。
// 命中護欄的聯盟會列在回傳的 outOfRange，PR 4b 要寫進 cron_business_runs，賽季中依 #488 的腳本重跑檢查。
export const OBSERVED_RANGE = Object.freeze({
  batterSlots: Object.freeze([6, 17]),
  pitcherSlots: Object.freeze([3, 11]),
  teams: Object.freeze([2, 10]),
})

export const SKILL_DEFAULTS = Object.freeze({
  categories: STANDARD_CATEGORIES,
  lowerIsBetter: LOWER_IS_BETTER,
  // 比率類門檻：打數 ≥ 10（b_ab）、出局 ≥ 9（p_outs，3 局）
  minAb: 10,
  minOuts: 9,
  // 百分位樣本池人數下限，不足視為中性
  minPool: 8,
  // 迴歸殘差的數值容差（相對於該池成績的尺度）。olsResiduals 為避免奇異矩陣加了 ridge（1e-9），成績「完全」由設定決定時
  // 殘差本來該是 0，實際會是 ±1e-10 等級的浮點殘差；百分位排名只比大小，會把這種雜訊放大成 0.21 對 0.79 的假差距。
  // 容差取 1e-6 × max(1, 該池成績的最大絕對值)：遠大於雜訊、遠小於真實資料裡任兩個不同殘差的差距。
  residualRelTol: 1e-6,
  ridge: 1e-9,
  range: OBSERVED_RANGE,
})

const withDefaults = (opts) => (opts ? { ...SKILL_DEFAULTS, ...opts } : SKILL_DEFAULTS)

const toNumber = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v))

// ── 先發名額 ────────────────────────────────────────────────
// roster_positions（{ C: 1, P: 3, BN: 3, … }）→ { bat, pit }（先發名額）
export function startingSlots(rosterPositions) {
  const rp = rosterPositions || {}
  const sum = (keys) => keys.reduce((s, k) => s + (Number(rp[k]) || 0), 0)
  return { bat: sum(BATTER_SLOT_KEYS), pit: sum(PITCHER_SLOT_KEYS) }
}

// ── 數值工具 ────────────────────────────────────────────────
// 把彼此差距 ≤ tol 的值視為同一個值（依排序後相鄰差距做單連結分群，群內取平均），保持原順序回傳。
// 鏈狀資料（A–B、B–C 都在容差內、A–C 超出）會被併成一群；實務上容差只有 1e-6 量級，雜訊以外的真實差距遠大於它。
export function snapTies(values, tol) {
  const n = values.length
  const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b] || a - b)
  const out = new Array(n)
  let i = 0
  while (i < n) {
    let j = i
    while (j + 1 < n && values[order[j + 1]] - values[order[j]] <= tol) j++
    let sum = 0
    for (let k = i; k <= j; k++) sum += values[order[k]]
    const avg = sum / (j - i + 1)
    for (let k = i; k <= j; k++) out[order[k]] = avg
    i = j + 1
  }
  return out
}

// 最小平方法（含截距）。x：每筆的預測變數陣列；回傳每筆的殘差。斜率項加一點 ridge 避免奇異（共線性時不會爆）。
export function olsResiduals(x, y, ridge = SKILL_DEFAULTS.ridge) {
  const n = y.length
  const p = (x[0]?.length || 0) + 1
  const A = Array.from({ length: p }, () => new Array(p + 1).fill(0))
  for (let i = 0; i < n; i++) {
    const row = [1, ...x[i]]
    for (let a = 0; a < p; a++) {
      for (let b = 0; b < p; b++) A[a][b] += row[a] * row[b]
      A[a][p] += row[a] * y[i]
    }
  }
  for (let a = 1; a < p; a++) A[a][a] += ridge
  for (let c = 0; c < p; c++) {
    let piv = c
    for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r
    ;[A[c], A[piv]] = [A[piv], A[c]]
    const d = A[c][c] || 1e-12
    for (let r = 0; r < p; r++) {
      if (r === c) continue
      const f = A[r][c] / d
      for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]
    }
  }
  const beta = A.map((row, i) => row[p] / (row[i] || 1e-12))
  return y.map((yi, i) => yi - (beta[0] + x[i].reduce((s, xv, j) => s + beta[j + 1] * xv, 0)))
}

// 平均名次（0 起算，平手取平均）
function averageRanks(values) {
  const idx = values.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0] || x[1] - y[1])
  const out = new Array(values.length)
  let i = 0
  while (i < idx.length) {
    let j = i
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++
    const avg = (i + j) / 2
    for (let k = i; k <= j; k++) out[idx[k][1]] = avg
    i = j + 1
  }
  return out
}

// 一組樣本內的百分位（0–1，平手取平均名次，池內平均恰為 0.5；lowerBetter 時值越小越好）。
// 公式：(平均名次 − 1) / (n − 1)，等價於 Postgres 的 (r − 1 + (ties − 1) / 2.0) / (n − 1)，不是 percent_rank()。
export function percentiles(values, lowerBetter = false) {
  const n = values.length
  if (n === 0) return []
  if (n === 1) return [0.5]
  const goodness = lowerBetter ? values.map((v) => -v) : values
  return averageRanks(goodness).map((r) => r / (n - 1))
}

const clampTo = (value, [lo, hi]) => Math.min(hi, Math.max(lo, value))

// ── 週表現 P ────────────────────────────────────────────────
// teamWeeks：每筆代表「一位玩家在一個聯盟某一週的球隊」：
//   { manager_id, league_id, week_start（YYYY-MM-DD）, stats（v_weekly_manager_stats 的欄位：b_pa、b_ab、b_hr…、p_outs、p_era…，
//     數字或字串都可），startingSlots: { bat, pit }（見 startingSlots()），leagueSize（聯盟成員數）, active（可省略，預設由 stats 判定）}
//   scoringType 可以帶但不使用：三種計分方式放進同一個池（#488：各計分方式的平均 P 差 ≤ 0.02，在雜訊範圍內）。
//
// 回傳：
//   teamP：Map（`${league_id}|${manager_id}|${week_start}` → 球隊週 P）；只有活躍的球隊週有值
//   managerWeeks：Map（manager_id → [{ week_start, P, teams }]，依週由舊到新）；同玩家同週多個聯盟先平均
//   outOfRange：[{ league_id, field: 'batterSlots'|'pitcherSlots'|'teams', value, clamped }]（同聯盟同欄位只列一次）
//   stats：{ teamWeeks, activeTeamWeeks, evals, neutral, pools, smallPools }
export const teamKey = (t) => `${t.league_id}|${t.manager_id}|${t.week_start}`

export function computeWeeklyP(teamWeeks, opts) {
  const o = withDefaults(opts)
  const cols = [...o.categories.batter, ...o.categories.pitcher]
  const sideOf = (col) => (col.startsWith('b_') ? 'bat' : 'pit')
  const isRate = (col) => BATTER_RATE_COLS.has(col) || PITCHER_RATE_COLS.has(col)
  const qualifies = (col, stats) => {
    if (BATTER_RATE_COLS.has(col)) return toNumber(stats.b_ab) >= o.minAb
    if (PITCHER_RATE_COLS.has(col)) return toNumber(stats.p_outs) >= o.minOuts
    return true
  }

  const seen = new Set()
  const actives = []
  const outOfRange = []
  const reported = new Set()
  const report = (league_id, field, value, clamped) => {
    const k = `${league_id}|${field}`
    if (reported.has(k)) return
    reported.add(k)
    outOfRange.push({ league_id, field, value, clamped })
  }

  for (const t of teamWeeks) {
    if (t.manager_id == null || t.league_id == null || !t.week_start) {
      throw new TypeError('teamWeeks 每筆都要有 manager_id、league_id、week_start')
    }
    const id = teamKey(t)
    if (seen.has(id)) throw new RangeError(`同一位玩家同一聯盟同一週有重複的球隊週：${id}`)
    seen.add(id)
    const stats = t.stats || {}
    const active = t.active ?? (toNumber(stats.b_pa) > 0 || toNumber(stats.p_outs) > 0)
    if (!active) continue
    actives.push({ id, t, stats })
  }

  // 每筆的預測變數（先夾在已觀測範圍內）；聯盟隊數不是有限數字時，整隊所有類別視為中性
  const prepared = actives.map(({ id, t, stats }) => {
    const teamsRaw = toNumber(t.leagueSize)
    let teams = null
    if (Number.isFinite(teamsRaw)) {
      teams = clampTo(teamsRaw, o.range.teams)
      if (teams !== teamsRaw) report(t.league_id, 'teams', teamsRaw, teams)
    }
    const slots = {}
    for (const [side, field, rng] of [['bat', 'batterSlots', o.range.batterSlots], ['pit', 'pitcherSlots', o.range.pitcherSlots]]) {
      const raw = toNumber(t.startingSlots?.[side])
      if (Number.isFinite(raw) && raw > 0) {
        slots[side] = clampTo(raw, rng)
        if (slots[side] !== raw) report(t.league_id, field, raw, slots[side])
      } else slots[side] = null
    }
    return { id, t, stats, teams, slots }
  })

  // 樣本池：同週同類別（所有聯盟、所有計分方式一起）
  const pools = new Map()
  for (const p of prepared) {
    if (p.teams === null) continue
    for (const col of cols) {
      if (isRate(col) && !qualifies(col, p.stats)) continue
      const v = toNumber(p.stats[col])
      if (!Number.isFinite(v)) continue
      const slot = p.slots[sideOf(col)]
      if (slot === null) continue
      const key = `${p.t.week_start}|${col}`
      if (!pools.has(key)) pools.set(key, { col, items: [] })
      pools.get(key).items.push({ id: p.id, value: v, x: [slot, p.teams] })
    }
  }

  const pOf = new Map() // `${週}|${類別}` → Map(id → 百分位)
  let smallPools = 0
  for (const [key, { col, items }] of pools) {
    if (items.length < o.minPool) {
      smallPools++
      continue
    }
    // 依 id 排序，擬合與輸入順序無關
    items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const ys = items.map((it) => it.value)
    const scale = Math.max(1, ...ys.map(Math.abs))
    // 殘差先做容差分群再排名：完全線性、共線性、全員殘差相同時，百分位要全部是 0.5
    const res = snapTies(olsResiduals(items.map((it) => it.x), ys, o.ridge), o.residualRelTol * scale)
    const pct = percentiles(res, o.lowerIsBetter.has(col))
    pOf.set(key, new Map(items.map((it, i) => [it.id, pct[i]])))
  }

  const teamP = new Map()
  let evals = 0
  let neutral = 0
  for (const p of prepared) {
    let sum = 0
    for (const col of cols) {
      const pct = pOf.get(`${p.t.week_start}|${col}`)?.get(p.id)
      evals++
      if (pct === undefined) {
        neutral++
        sum += 0.5
      } else sum += pct
    }
    teamP.set(p.id, sum / cols.length)
  }

  // 玩家週 P：同玩家同週所有球隊週 P 的平均
  const byManager = new Map()
  for (const p of prepared) {
    const m = byManager.get(p.t.manager_id) || new Map()
    const e = m.get(p.t.week_start) || { sum: 0, teams: 0 }
    e.sum += teamP.get(p.id)
    e.teams++
    m.set(p.t.week_start, e)
    byManager.set(p.t.manager_id, m)
  }
  const managerWeeks = new Map()
  for (const [mgr, weeks] of byManager) {
    managerWeeks.set(
      mgr,
      [...weeks.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([week_start, e]) => ({ week_start, P: e.sum / e.teams, teams: e.teams })),
    )
  }

  return {
    teamP,
    managerWeeks,
    outOfRange,
    stats: {
      teamWeeks: teamWeeks.length,
      activeTeamWeeks: prepared.length,
      evals,
      neutral,
      pools: pools.size,
      smallPools,
    },
  }
}

// ── 實力分 ──────────────────────────────────────────────────
// managerWeeks：computeWeeklyP 回傳的 Map；asOfWeek：統計到哪一週（含，YYYY-MM-DD，呼叫端要確保該週成績已定案）。
// 每位玩家取「截至 asOfWeek 最近的 skillWindow 個有資料的週」（預設 4，含當週）的玩家週 P，交給 rating.js 的 skillScore
// （小樣本往 0.5 收縮、換成積分尺度）。沒有任何週的玩家不會出現在結果裡（呼叫端視為 500，也就是 skillScore 的 n = 0）。
// 回傳 Map(manager_id → { skill, weeks（實際用了幾週）, lastWeek })。
export function computeSkillScores({ managerWeeks, asOfWeek }, opts) {
  if (!asOfWeek) throw new TypeError('asOfWeek 必填（YYYY-MM-DD）')
  const out = new Map()
  for (const [mgr, weeks] of managerWeeks) {
    const upTo = weeks.filter((w) => w.week_start <= asOfWeek)
    if (upTo.length === 0) continue
    const skill = skillScore({ weeklyPercentiles: upTo.map((w) => w.P) }, opts)
    const used = upTo.slice(-(opts?.skillWindow ?? RATING_DEFAULTS.skillWindow))
    out.set(mgr, { skill, weeks: used.length, lastWeek: used[used.length - 1].week_start })
  }
  return out
}
