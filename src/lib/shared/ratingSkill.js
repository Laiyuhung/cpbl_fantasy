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
//   - 設定護欄（見 OBSERVED_RANGE）：預測變數超出已觀測範圍時，在 extrapolateFactor（1.5）倍以內直接外插、超出就視為中性（#493）。
//   - 池內的球隊週先依 id 排序再擬合，結果與輸入順序無關（浮點加總也一致）。
//   - 輸入是呼叫端（PR 4b）能直接從資料庫讀到的形狀，輸出帶出護欄命中的聯盟，方便寫進 cron_business_runs 觀測。

import { RATING_DEFAULTS, skillScore } from './rating.js'
import { isoWeekStart, addDays } from './ratingDates.js'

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
// 護欄決定（#493 修正：原本「夾在邊界值內、成績不動」會讓超出範圍的聯盟整體 P 系統性偏高約 0.16～0.17，因為成績會隨名額放大，
// 夾住後預測值偏低、殘差偏正；直接外插則幾乎不偏）：
//   - 範圍內：與 #488 腳本完全相同；
//   - 超出範圍、但在 extrapolateFactor（1.5）倍以內（下限 ÷ 1.5、上限 × 1.5，例如打擊先發 4～25.5）：不夾，原值保留，
//     迴歸只用範圍內的球隊擬合直線再外插，外插的球隊不會影響別人的校正；
//   - 超出 1.5 倍：線性模型沒有任何依據，該邊（隊數則整隊）視為中性（P = 0.5），不硬猜。
// 命中護欄的聯盟會列在回傳的 outOfRange（區分 extrapolated／neutral）與 stats.outOfRangeLeagues，PR 4b-2 要寫進 cron_business_runs，
// 賽季中依 #488 的腳本重跑檢查。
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
  // 超出已觀測範圍多少倍以內直接外插（見上方說明）；超過就視為中性
  extrapolateFactor: 1.5,
  // 實力分「太久沒打」：最後一個有資料的週距 asOfWeek 超過這麼多個日曆週，就沒有實力分（當 500）。null／Infinity 關閉。
  maxStaleWeeks: 8,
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

// 最小平方法（含截距）。x：每筆的預測變數陣列；斜率項加一點 ridge 避免奇異（共線性時不會爆）。
// 回傳 { beta, predict(xRow) }：predict 可用在「沒有參與擬合」的資料上（外插）。
export function olsFit(x, y, ridge = SKILL_DEFAULTS.ridge) {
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
  return { beta, predict: (xr) => beta[0] + xr.reduce((s, xv, j) => s + beta[j + 1] * xv, 0) }
}

// 最小平方法的殘差（每筆 y 減去擬合值）
export function olsResiduals(x, y, ridge = SKILL_DEFAULTS.ridge) {
  const { predict } = olsFit(x, y, ridge)
  return y.map((yi, i) => yi - predict(x[i]))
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

// 預測變數相對已觀測範圍的位置：
//   'in'           在範圍內（與 #488 腳本完全相同）
//   'extrapolated' 超出範圍但在 factor 倍以內（下限 ÷ factor、上限 × factor）：不夾，原值保留，迴歸只用範圍內的球隊擬合，
//                  再用擬合出的直線預測這些球隊（外插）。
//   'neutral'      超出 factor 倍：線性模型沒有任何依據，該邊（隊數則整隊）視為中性
const classify = (value, [lo, hi], factor) => {
  if (value >= lo && value <= hi) return 'in'
  if (value >= lo / factor && value <= hi * factor) return 'extrapolated'
  return 'neutral'
}
const deviationFrom = (value, [lo, hi]) => (value < lo ? lo - value : value > hi ? value - hi : 0)

// ── 週表現 P ────────────────────────────────────────────────
// teamWeeks：每筆代表「一位玩家在一個聯盟某一週的球隊」：
//   { manager_id, league_id, week_start（YYYY-MM-DD）, week_end（可省略，週結束日；沒給就用 week_start + 6 天，
//     所以 computeSkillScores 的 asOfDate 一定能排除還沒打完的週，#499）,
//     stats（v_weekly_manager_stats 的欄位：b_pa、b_ab、b_hr…、p_outs、p_era…，數字或字串都可），
//     startingSlots: { bat, pit }（見 startingSlots()），leagueSize（聯盟成員數）, active（可省略，預設由 stats 判定）}
//   scoringType 可以帶但不使用：三種計分方式放進同一個池（#488：各計分方式的平均 P 差 ≤ 0.02，在雜訊範圍內）。
//
// 回傳：
//   teamP：Map（`${league_id}|${manager_id}|${week_start}` → 球隊週 P）；只有活躍的球隊週有值
//   managerWeeks：Map（manager_id → [{ week_start, week_end, P, teams }]，依週由舊到新）；同玩家同週多個聯盟先平均。
//     「沒有資訊」的球隊週（所有類別都是中性：隊數未知、池不足、全部類別缺值…）不進這裡，所以不會佔去實力分最近 4 週的名額（#493）。
//   outOfRange：[{ league_id, field: 'batterSlots'|'pitcherSlots'|'teams', value, action: 'extrapolated'|'neutral', range }]
//     （同聯盟同欄位只列一次，取離範圍最遠的值；依 league_id、field 排序）
//   stats：{ teamWeeks, activeTeamWeeks, evals, neutral, pools, smallPools, uninformativeTeamWeeks,
//            outOfRangeLeagues: { extrapolated, neutral } }（命中護欄的聯盟數；同一聯盟只要有一個欄位是 neutral 就算 neutral）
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
  const reported = new Map() // `${league}|${field}` → { league_id, field, value, action, range }
  const report = (league_id, field, value, action, range) => {
    const k = `${league_id}|${field}`
    const cur = reported.get(k)
    // 同聯盟同欄位只列一次；取離範圍最遠的值，與輸入順序無關
    if (cur && (deviationFrom(cur.value, range) > deviationFrom(value, range) || (deviationFrom(cur.value, range) === deviationFrom(value, range) && cur.value <= value))) return
    reported.set(k, { league_id, field, value, action, range: [...range] })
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

  // 每筆的預測變數。聯盟隊數不是有限數字、或超出 factor 倍範圍：整隊所有類別視為中性；
  // 某邊先發名額無效（≤ 0、缺）或超出 factor 倍範圍：該邊的類別視為中性；
  // 超出範圍但在 factor 倍以內：保留原值（外插），並記下這筆「不在擬合範圍內」。
  const prepared = actives.map(({ id, t, stats }) => {
    const teamsRaw = toNumber(t.leagueSize)
    let teams = null
    let teamsIn = true
    if (Number.isFinite(teamsRaw)) {
      const c = classify(teamsRaw, o.range.teams, o.extrapolateFactor)
      if (c !== 'neutral') {
        teams = teamsRaw
        teamsIn = c === 'in'
      }
      if (c !== 'in') report(t.league_id, 'teams', teamsRaw, c, o.range.teams)
    }
    const slots = {}
    const slotsIn = {}
    for (const [side, field, rng] of [['bat', 'batterSlots', o.range.batterSlots], ['pit', 'pitcherSlots', o.range.pitcherSlots]]) {
      const raw = toNumber(t.startingSlots?.[side])
      slots[side] = null
      slotsIn[side] = true
      if (Number.isFinite(raw) && raw > 0) {
        const c = classify(raw, rng, o.extrapolateFactor)
        if (c !== 'neutral') {
          slots[side] = raw
          slotsIn[side] = c === 'in'
        }
        if (c !== 'in') report(t.league_id, field, raw, c, rng)
      }
    }
    return { id, t, stats, teams, teamsIn, slots, slotsIn }
  })

  // 樣本池：同週同類別（所有聯盟、所有計分方式一起）
  const pools = new Map()
  for (const p of prepared) {
    if (p.teams === null) continue
    for (const col of cols) {
      if (isRate(col) && !qualifies(col, p.stats)) continue
      const v = toNumber(p.stats[col])
      if (!Number.isFinite(v)) continue
      const side = sideOf(col)
      const slot = p.slots[side]
      if (slot === null) continue
      const key = `${p.t.week_start}|${col}`
      if (!pools.has(key)) pools.set(key, { col, items: [] })
      pools.get(key).items.push({ id: p.id, value: v, x: [slot, p.teams], fit: p.teamsIn && p.slotsIn[side] })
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
    // 只用「在已觀測範圍內」的球隊擬合直線，外插的球隊不影響別人的校正；全部都在範圍內時與 #488 腳本完全相同。
    // 邊界行為（#499-4）：範圍內的球隊不足 minPool 時整池中性，連範圍內的球隊也沒有該類別的百分位；正式資料每週池有數百隊，不會發生。
    const fitItems = items.every((it) => it.fit) ? items : items.filter((it) => it.fit)
    if (fitItems.length < o.minPool) {
      smallPools++
      continue
    }
    const model = olsFit(fitItems.map((it) => it.x), fitItems.map((it) => it.value), o.ridge)
    const ys = items.map((it) => it.value)
    const scale = Math.max(1, ...ys.map(Math.abs))
    // 殘差先做容差分群再排名：完全線性、共線性、全員殘差相同時，百分位要全部是 0.5
    const res = snapTies(items.map((it) => it.value - model.predict(it.x)), o.residualRelTol * scale)
    const pct = percentiles(res, o.lowerIsBetter.has(col))
    pOf.set(key, new Map(items.map((it, i) => [it.id, pct[i]])))
  }

  const teamP = new Map()
  const informative = new Set()
  let evals = 0
  let neutral = 0
  for (const p of prepared) {
    let sum = 0
    let real = 0
    for (const col of cols) {
      const pct = pOf.get(`${p.t.week_start}|${col}`)?.get(p.id)
      evals++
      if (pct === undefined) {
        neutral++
        sum += 0.5
      } else {
        sum += pct
        real++
      }
    }
    teamP.set(p.id, sum / cols.length)
    if (real > 0) informative.add(p.id)
  }

  // 玩家週 P：同玩家同週所有「有資訊」的球隊週 P 的平均
  const byManager = new Map()
  for (const p of prepared) {
    if (!informative.has(p.id)) continue
    const m = byManager.get(p.t.manager_id) || new Map()
    const e = m.get(p.t.week_start) || { sum: 0, teams: 0, end: null }
    e.sum += teamP.get(p.id)
    e.teams++
    const end = p.t.week_end || addDays(p.t.week_start, 6)
    if (e.end === null || end > e.end) e.end = end
    m.set(p.t.week_start, e)
    byManager.set(p.t.manager_id, m)
  }
  const managerWeeks = new Map()
  for (const [mgr, weeks] of byManager) {
    managerWeeks.set(
      mgr,
      [...weeks.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([week_start, e]) => ({ week_start, week_end: e.end, P: e.sum / e.teams, teams: e.teams })),
    )
  }

  const outOfRange = [...reported.values()].sort((a, b) => (a.league_id < b.league_id ? -1 : a.league_id > b.league_id ? 1 : a.field < b.field ? -1 : a.field > b.field ? 1 : 0))
  const leagueAction = new Map()
  for (const r of outOfRange) {
    if (r.action === 'neutral' || !leagueAction.has(r.league_id)) leagueAction.set(r.league_id, r.action)
  }
  const outOfRangeLeagues = { extrapolated: 0, neutral: 0 }
  for (const action of leagueAction.values()) outOfRangeLeagues[action]++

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
      uninformativeTeamWeeks: prepared.length - informative.size,
      outOfRangeLeagues,
    },
  }
}

// ── 實力分 ──────────────────────────────────────────────────
const WEEK_MS = 7 * 86400000
const weeksBetween = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / WEEK_MS

// managerWeeks：computeWeeklyP 回傳的 Map；asOfWeek：統計到哪一週（含，YYYY-MM-DD，呼叫端要確保該週成績已定案）。
// 每位玩家取「截至 asOfWeek 最近的 skillWindow 個有資料的週」（預設 4，含當週）的玩家週 P，交給 rating.js 的 skillScore
// （小樣本往 0.5 收縮、換成積分尺度）。沒有任何週的玩家不會出現在結果裡（呼叫端視為 500，也就是 skillScore 的 n = 0）。
//
// 三個讓實力分「不採信舊資料」的規則（#493）：
//   - maxStaleWeeks（預設 8，可覆寫；設 null／Infinity 關閉）：最後一個有資料的週距 asOfWeek 超過這麼多個日曆週，
//     視為「太久沒打」，這位玩家沒有實力分（呼叫端當 500）。停賽很久的人不會一直拿舊的實力分去拉戰績分。
//   - seasonStart（可選，YYYY-MM-DD）：週起始日早於它的資料一律不採信，賽季邊界等於重設（跨賽季不沿用上一季的表現）。
//     預設不啟用；正式接線（PR 4b-2）要傳入該賽季的第一個週起始日。
//   - asOfDate（可選，YYYY-MM-DD）：有 week_end 的週，週結束日晚於它的（還沒打完）不採信，避免拿打到一半的成績算實力分。
//     computeWeeklyP 回傳的週一定帶 week_end（沒給就推算 week_start + 6 天，#499）。
// 「太久沒打」用日曆週（週一起算）的距離比：asOfWeek 與 lastWeek 都先換成所在週的週一再相減。這樣呼叫端不論傳週一（直接呼叫）
// 還是傳週日（skillProvider 把結算日當 asOfWeek），最後資料週距 8 週整都還算、9 週不算，兩種呼叫方式結果一致（#499）。
// 回傳 Map(manager_id → { skill, weeks（實際用了幾週）, lastWeek })。
export function computeSkillScores({ managerWeeks, asOfWeek, asOfDate, seasonStart }, opts) {
  if (!asOfWeek) throw new TypeError('asOfWeek 必填（YYYY-MM-DD）')
  const maxStale = opts && 'maxStaleWeeks' in opts ? opts.maxStaleWeeks : SKILL_DEFAULTS.maxStaleWeeks
  const out = new Map()
  for (const [mgr, weeks] of managerWeeks) {
    const upTo = weeks.filter(
      (w) => w.week_start <= asOfWeek && (!seasonStart || w.week_start >= seasonStart) && (!asOfDate || !w.week_end || w.week_end <= asOfDate),
    )
    if (upTo.length === 0) continue
    const lastWeek = upTo[upTo.length - 1].week_start
    if (maxStale != null && Number.isFinite(maxStale) && weeksBetween(isoWeekStart(lastWeek), isoWeekStart(asOfWeek)) > maxStale) continue
    const skill = skillScore({ weeklyPercentiles: upTo.map((w) => w.P) }, opts)
    const used = upTo.slice(-(opts?.skillWindow ?? RATING_DEFAULTS.skillWindow))
    out.set(mgr, { skill, weeks: used.length, lastWeek: used[used.length - 1].week_start })
  }
  return out
}

// 給 ratingReplay.replay 用的實力分提供者：replay(matchups, { skill: skillProvider(...) })。
//   at(batchDate)：這個結算日當下每位玩家的實力分 Map(manager_id → 數字)，只列有實力分的人（沒列的人當 500）。
//     以結算日當作 asOfWeek／asOfDate：只用週起始日 ≤ 結算日、且已打完（週結束日 ≤ 結算日）的週；
//     「太久沒打」以日曆週比較（見 computeSkillScores），結算日是週幾都不影響。
//   leagueMembers：Map(league_id → [manager_id…])，算 LSI 用（呼叫端負責排除測試盟）。
// 同一個結算日只算一次。
export function skillProvider({ managerWeeks, leagueMembers, seasonStart }, opts) {
  const cache = new Map()
  return {
    leagueMembers,
    at(batchDate) {
      if (!cache.has(batchDate)) {
        const scores = computeSkillScores({ managerWeeks, asOfWeek: batchDate, asOfDate: batchDate, seasonStart }, opts)
        cache.set(batchDate, new Map([...scores].map(([id, v]) => [id, v.skill])))
      }
      return cache.get(batchDate)
    },
  }
}
