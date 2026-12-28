// 積分系統（issue #484）PR 4 前置確認用的純函式：不連資料庫、不依賴 src/。
// 統計小工具與類別欄位對應與乾跑（scripts/lib/rating-dryrun-core.mjs）共用，不重複實作。
// 規則與乾跑報告相同：週表現 P = 該隊所用類別的百分位平均（平手取平均名次、池內平均恰為 0.5）。

export const MIN_POOL = 8 // 百分位樣本池的人數下限，不足視為中性（0.5）

import {
  mean, std, quantiles, pearson, ranks, spearman, spearmanBrown, seededShuffle, LOWER_IS_BETTER, BATTER_RATE_COLS, PITCHER_RATE_COLS,
  categoryColumn, groupPercentiles, weekParity, aggregateManagerWeeks,
} from './rating-dryrun-core.mjs'

export {
  mean, std, quantiles, pearson, ranks, spearman, spearmanBrown, seededShuffle, LOWER_IS_BETTER, BATTER_RATE_COLS, PITCHER_RATE_COLS,
  categoryColumn, groupPercentiles, weekParity, aggregateManagerWeeks,
}

export const isRateCol = (col) => BATTER_RATE_COLS.has(col) || PITCHER_RATE_COLS.has(col)
export const sideOf = (col) => (col.startsWith('b_') ? 'batter' : 'pitcher')

// ── 先發名額 ────────────────────────────────────────────────
export const BATTER_SLOT_KEYS = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'OF', 'CI', 'MI', 'Util']
export const PITCHER_SLOT_KEYS = ['SP', 'RP', 'P']

/** roster_positions（{ C: 1, P: 3, BN: 3, … }）→ 先發名額；BN／Minor／IL 不算先發 */
export function slotCounts(rosterPositions) {
  const rp = rosterPositions || {}
  const sum = (keys) => keys.reduce((s, k) => s + (Number(rp[k]) || 0), 0)
  const batter = sum(BATTER_SLOT_KEYS)
  const pitcher = sum(PITCHER_SLOT_KEYS)
  return { batter, pitcher, total: batter + pitcher }
}
export const slotBand = (total) => (total <= 16 ? 'S' : total <= 18 ? 'M' : 'L')
export const teamsBand = (teams) => (teams <= 4 ? 'T4' : teams <= 6 ? 'T6' : 'T7+')

// ── 標準類別 ────────────────────────────────────────────────
/**
 * 各類別被多少個聯盟採用；回傳 [{ col, side, leagues }]，由多到少。
 * leagues：[{ batter_cats: string[], pitcher_cats: string[] }]；available：週統計實際有的欄位（沒有的不算）。
 */
export function categoryUsage(leagues, available) {
  const count = new Map()
  for (const l of leagues) {
    const cols = new Set()
    for (const t of l.batter_cats || []) cols.add(categoryColumn('batter', t))
    for (const t of l.pitcher_cats || []) cols.add(categoryColumn('pitcher', t))
    for (const c of cols) if (!available || available.has(c)) count.set(c, (count.get(c) || 0) + 1)
  }
  return [...count.entries()]
    .map(([col, n]) => ({ col, side: sideOf(col), leagues: n }))
    .sort((a, b) => b.leagues - a.leagues || (a.col < b.col ? -1 : 1))
}
/** 標準類別：打擊與投手各取使用聯盟數最多的前 perSide 個 */
export function pickStandard(usage, perSide = 5) {
  return {
    batter: usage.filter((u) => u.side === 'batter').slice(0, perSide).map((u) => u.col),
    pitcher: usage.filter((u) => u.side === 'pitcher').slice(0, perSide).map((u) => u.col),
  }
}

// ── 週表現 P（可選校正方法） ───────────────────────────────────
export const METHODS = ['none', 'groupSlots', 'groupSlotsTeams', 'perSlot', 'regression']
export const METHOD_LABEL = {
  none: '不校正',
  groupSlots: '(1a) 依先發格數分組',
  groupSlotsTeams: '(1b) 依先發格數×聯盟隊數分組',
  perSlot: '(2) 累積型成績除以先發名額',
  regression: '(3) 迴歸校正（殘差）',
}

/**
 * 迴歸殘差的數值容差（相對於該池成績的尺度）。
 * 為什麼需要：olsResiduals 為了避免奇異矩陣加了 ridge（1e-9），成績「完全」由設定決定時殘差本來該是 0，
 * 實際會是 ±1e-10 等級的浮點殘差；百分位排名是純比大小，會把這種雜訊放大成 0.21 對 0.79 這樣的明顯差距。
 * 容差取 1e-6 × max(1, 該池成績的最大絕對值)：遠大於浮點／ridge 雜訊（~1e-10），又遠小於真實資料裡任兩個不同殘差的差距
 * （累積型成績是整數、打擊率／防禦率／WHIP 的分母至多一百多，不同球隊的成績相差至少 1e-5 的量級）。
 */
export const RESIDUAL_REL_TOL = 1e-6

/**
 * 把彼此差距 ≤ tol 的值視為同一個值（依排序後相鄰差距做單連結分群，群內取平均），保持原順序回傳。
 * 用在迴歸殘差進百分位排名之前：雜訊等級的差距不應該被排成名次差。
 */
export function snapTies(values, tol) {
  const n = values.length
  const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b])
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

/** 最小平方法（含截距）。x：每筆的預測變數陣列；回傳每筆的殘差。加一點 ridge 避免奇異。 */
export function olsResiduals(x, y, ridge = 1e-9) {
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

/**
 * 計算每個球隊週的 P。
 * teamWeeks：[{ id, league, ws, active, row }]，row 是週統計列（數值欄位可為字串或數字）
 * cfgOf(league)：{ slots: { batter, pitcher, total }, teams }
 * cols：標準類別欄位；method：METHODS 之一；qualifies(col,row)：比率類是否有資格（預設 b_ab>0／p_outs>0）
 * 回傳 { P: Map(id→P), evals, neutral, poolSizes }
 */
export function computeP(teamWeeks, cols, cfgOf, method, qualifies = defaultQualifies) {
  const num = (v) => (v == null ? NaN : Number(v))
  const pools = new Map()
  for (const t of teamWeeks) {
    if (!t.active) continue
    const cfg = cfgOf(t.league)
    for (const col of cols) {
      if (!qualifies(col, t.row)) continue
      let v = num(t.row[col])
      if (!Number.isFinite(v)) continue
      let key = `${t.ws}|${col}`
      if (method === 'groupSlots') key += `|${slotBand(cfg.slots.total)}`
      else if (method === 'groupSlotsTeams') key += `|${slotBand(cfg.slots.total)}|${teamsBand(cfg.teams)}`
      else if (method === 'perSlot' && !isRateCol(col)) {
        const s = cfg.slots[sideOf(col)]
        if (!(s > 0)) continue
        v /= s
      }
      if (!pools.has(key)) pools.set(key, [])
      pools.get(key).push({ key: t.id, value: v, col, cfg })
    }
  }
  const pOf = new Map()
  const poolSizes = []
  for (const [key, items] of pools) {
    poolSizes.push(items.length)
    if (items.length < MIN_POOL) continue
    const col = items[0].col
    let use = items
    if (method === 'regression') {
      const side = sideOf(col)
      const x = items.map((it) => [it.cfg.slots[side], it.cfg.teams])
      const ys = items.map((it) => it.value)
      const scale = Math.max(1, ...ys.map(Math.abs))
      // 殘差先做容差分群再排名（見 RESIDUAL_REL_TOL）：完全線性、共線性、全員殘差相同時，百分位要全部是 0.5
      const res = snapTies(olsResiduals(x, ys), RESIDUAL_REL_TOL * scale)
      use = items.map((it, i) => ({ key: it.key, value: res[i] }))
    }
    pOf.set(key, groupPercentiles(use.map((it) => ({ key: it.key, value: it.value })), LOWER_IS_BETTER.has(col)))
  }
  const P = new Map()
  let evals = 0
  let neutral = 0
  for (const t of teamWeeks) {
    if (!t.active) continue
    const cfg = cfgOf(t.league)
    const scores = []
    for (const col of cols) {
      let key = `${t.ws}|${col}`
      if (method === 'groupSlots') key += `|${slotBand(cfg.slots.total)}`
      else if (method === 'groupSlotsTeams') key += `|${slotBand(cfg.slots.total)}|${teamsBand(cfg.teams)}`
      const p = pOf.get(key)?.get(t.id)
      evals++
      if (p == null) {
        neutral++
        scores.push(0.5)
      } else scores.push(p)
    }
    P.set(t.id, mean(scores))
  }
  return { P, evals, neutral, poolSizes }
}

export function defaultQualifies(col, row, { minAb = 1, minOuts = 1 } = {}) {
  const num = (v) => (v == null ? NaN : Number(v))
  if (BATTER_RATE_COLS.has(col)) return num(row.b_ab) >= minAb
  if (PITCHER_RATE_COLS.has(col)) return num(row.p_outs) >= minOuts
  return true
}

// ── 評估指標 ────────────────────────────────────────────────
/**
 * P 的品質指標。
 * teamWeeks：同 computeP；P：Map(id→P)；leagueCfg：Map(league→{ slots, teams })
 * teamWeeks 每筆要有 { id, league, mgr, ws, active }。
 * 回傳：聯盟層級與設定的相關（含置換檢定的雜訊基準）、奇偶週信度、前後半季相關、玩家層級分布。
 */
export function evaluate(teamWeeks, P, leagueCfg, { permutations = 200, seed = 7 } = {}) {
  const active = teamWeeks.filter((t) => t.active && P.has(t.id))
  const byLeague = new Map()
  for (const t of active) {
    if (!byLeague.has(t.league)) byLeague.set(t.league, [])
    byLeague.get(t.league).push(P.get(t.id))
  }
  const leagues = [...byLeague.keys()]
  const meanP = leagues.map((l) => mean(byLeague.get(l)))
  const cfgs = leagues.map((l) => leagueCfg.get(l))
  const corr = {
    slotsTotal: spearman(meanP, cfgs.map((c) => c.slots.total)),
    slotsBatter: spearman(meanP, cfgs.map((c) => c.slots.batter)),
    slotsPitcher: spearman(meanP, cfgs.map((c) => c.slots.pitcher)),
    teams: spearman(meanP, cfgs.map((c) => c.teams)),
  }
  // 雜訊基準：把「球隊」（同一玩家在同一聯盟，整季的 P 序列不拆開）隨機打散到各聯盟（維持各聯盟的球隊數），
  // 看聯盟平均 P 的標準差會有多大。整體打散是為了保留同一球隊跨週的相關性（玩家實力穩定），否則會低估自然波動。
  // 限制：同一玩家同時在多個聯盟的相關性仍未保留（每個聯盟的球隊視為獨立單位），所以基準仍可能略為偏低。
  const teamSeries = new Map()
  for (const t of active) {
    const k = `${t.league}|${t.mgr}`
    if (!teamSeries.has(k)) teamSeries.set(k, [])
    teamSeries.get(k).push(P.get(t.id))
  }
  const teamCounts = leagues.map((l) => new Set(active.filter((t) => t.league === l).map((t) => t.mgr)).size)
  const allTeams = [...teamSeries.keys()].sort().map((k) => teamSeries.get(k))
  const nullSds = []
  for (let s = 0; s < permutations; s++) {
    const sh = seededShuffle(allTeams, seed + s)
    let off = 0
    nullSds.push(std(teamCounts.map((n) => { const m = mean(sh.slice(off, off + n).flat()); off += n; return m })))
  }
  const leagueMeanSd = std(meanP)
  const nullSd = mean(nullSds)

  // 玩家層級
  const byMgr = new Map()
  for (const t of active) {
    if (!byMgr.has(t.mgr)) byMgr.set(t.mgr, [])
    byMgr.get(t.mgr).push({ ws: t.ws, P: P.get(t.id) })
  }
  const wsAll = [...new Set(active.map((t) => t.ws))].sort()
  const midWs = wsAll[Math.floor(wsAll.length / 2)]
  const odd = []
  const even = []
  const first = []
  const second = []
  const avgs = []
  for (const weeks of byMgr.values()) {
    const agg = aggregateManagerWeeks(weeks.map((w) => ({ ws: w.ws, P: w.P })))
    avgs.push(mean(agg.map((a) => a.P)))
    const o = agg.filter((a) => weekParity(a.ws) === 1)
    const e = agg.filter((a) => weekParity(a.ws) === 0)
    if (o.length >= 2 && e.length >= 2) { odd.push(mean(o.map((a) => a.P))); even.push(mean(e.map((a) => a.P))) }
    const f = agg.filter((a) => a.ws < midWs)
    const g = agg.filter((a) => a.ws >= midWs)
    if (f.length >= 2 && g.length >= 2) { first.push(mean(f.map((a) => a.P))); second.push(mean(g.map((a) => a.P))) }
  }
  const rHalf = pearson(odd, even)

  // 聯盟內相對表現的信度：先扣掉「同聯盟同週的平均 P」再算奇偶週。不管用哪種校正，聯盟層級的位移都已扣除，
  // 但分數之間的差距與尺度仍會影響結果（不等於只剩排序）；所以這欄只作參考，用來看「原始信度下降」是否與移除穩定的
  // 聯盟層級差異相符，不能證明下降完全來自移除設定干擾（也可能同時移除了部分真實的實力差異）。
  const lw = new Map()
  for (const t of active) {
    const k = `${t.league}|${t.ws}`
    if (!lw.has(k)) lw.set(k, [])
    lw.get(k).push(P.get(t.id))
  }
  const lwMean = new Map([...lw].map(([k, v]) => [k, mean(v)]))
  const byMgrDev = new Map()
  for (const t of active) {
    if (!byMgrDev.has(t.mgr)) byMgrDev.set(t.mgr, [])
    byMgrDev.get(t.mgr).push({ ws: t.ws, P: P.get(t.id) - lwMean.get(`${t.league}|${t.ws}`) })
  }
  const oddD = []
  const evenD = []
  for (const weeks of byMgrDev.values()) {
    const agg = aggregateManagerWeeks(weeks)
    const o = agg.filter((a) => weekParity(a.ws) === 1)
    const e = agg.filter((a) => weekParity(a.ws) === 0)
    if (o.length >= 2 && e.length >= 2) { oddD.push(mean(o.map((a) => a.P))); evenD.push(mean(e.map((a) => a.P))) }
  }
  return {
    reliabilityWithin: spearmanBrown(pearson(oddD, evenD)),
    leagues: leagues.length,
    teamWeeks: active.length,
    corr,
    leagueMeanSd,
    nullSd,
    excessSd: leagueMeanSd - nullSd,
    managers: avgs.length,
    managerSd: std(avgs),
    reliability: spearmanBrown(rHalf),
    rOddEven: rHalf,
    rHalves: pearson(first, second),
    reliabilityN: odd.length,
    halvesN: first.length,
  }
}
