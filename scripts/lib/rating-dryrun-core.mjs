// 積分系統（issue #484）乾跑用的純函式：不連資料庫、不依賴 src/。
// 乾跑腳本 scripts/rating-dryrun.mjs 與測試 tests/dryrun-core.test.mjs 共用。
// PR 2 會把正式版的純函式放進 src/lib/shared；這裡的版本只為了在正式資料上「先看分布」，兩邊的公式必須一致。

export const START_RATING = 500
export const SCALE = 200 // 預期勝率：差 100 分 → 強方約 76%，差 200 分 → 約 91%
export const K_BASE = 24
export const K_PROVISIONAL = 36 // 定位期（前 10 場已結算對戰）
export const PROVISIONAL_GAMES = 10
export const PLAYOFF_MULT = 1.5
export const RESULT_WEIGHT = 0.7 // S = 0.7 × 勝負 + 0.3 × 類別比例
export const SHARE_WEIGHT = 0.3

// 暫定分數段（issue #484 第六節）
export const TIERS = [
  { key: 'bronze', name: '青銅', min: -Infinity, max: 450 },
  { key: 'silver', name: '白銀', min: 450, max: 550 },
  { key: 'gold', name: '黃金', min: 550, max: 650 },
  { key: 'platinum', name: '白金', min: 650, max: 750 },
  { key: 'diamond', name: '鑽石', min: 750, max: Infinity },
]
export const tierOf = (rating) => TIERS.find((t) => rating >= t.min && rating < t.max)

export const expectedScore = (mine, theirs) => 1 / (1 + 10 ** ((theirs - mine) / SCALE))

/** 只有 Head-to-Head（類別計分）看類別得分比例；One Win、Fantasy Points 只看勝負（與 src/lib/shared/rating.js 的 matchScore 一致） */
export const usesCategoryShare = (scoringType) => scoringType === 'Head-to-Head'

/** 實際成績 S（站在 a 方）。result：1／0.5／0；share：a 方類別得分比例（0–1），沒有就只看勝負 */
export const actualScore = (result, share) => (share == null ? result : RESULT_WEIGHT * result + SHARE_WEIGHT * share)

/** 同一場對戰雙方用同一個 K（才能一加一減、總分守恆）：avg 取兩人平均，max 取較大者 */
export function matchK(gamesA, gamesB, playoff, mode = 'avg') {
  const ka = gamesA < PROVISIONAL_GAMES ? K_PROVISIONAL : K_BASE
  const kb = gamesB < PROVISIONAL_GAMES ? K_PROVISIONAL : K_BASE
  const k = mode === 'max' ? Math.max(ka, kb) : (ka + kb) / 2
  return playoff ? k * PLAYOFF_MULT : k
}

/**
 * 依批次（同一個結算日／同一週）重算戰績分。
 * matchups：[{ id, batch, a, b, result: 'a'|'b'|'tie', shareA: 0–1 | null, playoff: bool }]
 *   - batch 字串可排序（例如結束日 YYYY-MM-DD）；同一批的對戰一律用「批次開始時」的戰績分與場數（不管處理順序）。
 *   - rolling: true 時改成一場一場滾動（只拿來和週初結算比較，正式做法不用）。
 * 回傳 { ratings: Map, games: Map, batches, matches }
 */
export function runElo(matchups, { kMode = 'avg', rolling = false } = {}) {
  const ratings = new Map()
  const games = new Map()
  const get = (m, id, d) => (m.has(id) ? m.get(id) : d)
  const order = matchups.map((m, i) => [m, i]).sort((x, y) => (x[0].batch < y[0].batch ? -1 : x[0].batch > y[0].batch ? 1 : x[1] - y[1])).map((x) => x[0])
  let batches = 0
  let i = 0
  while (i < order.length) {
    let j = i
    while (j < order.length && order[j].batch === order[i].batch) j++
    const group = order.slice(i, j)
    batches++
    const snapR = rolling ? null : new Map(ratings)
    const snapG = rolling ? null : new Map(games)
    const deltas = new Map()
    const played = new Map()
    for (const m of group) {
      const rm = rolling ? ratings : snapR
      const gm = rolling ? games : snapG
      const ra = get(rm, m.a, START_RATING)
      const rb = get(rm, m.b, START_RATING)
      const k = matchK(get(gm, m.a, 0), get(gm, m.b, 0), m.playoff, kMode)
      const resultA = m.result === 'a' ? 1 : m.result === 'b' ? 0 : 0.5
      const sa = actualScore(resultA, m.shareA)
      const d = k * (sa - expectedScore(ra, rb))
      if (rolling) {
        ratings.set(m.a, ra + d)
        ratings.set(m.b, rb - d)
        games.set(m.a, get(games, m.a, 0) + 1)
        games.set(m.b, get(games, m.b, 0) + 1)
      } else {
        deltas.set(m.a, get(deltas, m.a, 0) + d)
        deltas.set(m.b, get(deltas, m.b, 0) - d)
        played.set(m.a, get(played, m.a, 0) + 1)
        played.set(m.b, get(played, m.b, 0) + 1)
      }
    }
    if (!rolling) {
      for (const [id, d] of deltas) ratings.set(id, get(ratings, id, START_RATING) + d)
      for (const [id, n] of played) games.set(id, get(games, id, 0) + n)
    }
    i = j
  }
  return { ratings, games, batches, matches: order.length }
}

// ── 統計小工具 ─────────────────────────────────────────────
export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN)
export const std = (a) => {
  if (a.length < 2) return NaN
  const m = mean(a)
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1))
}
/** 線性內插分位數；qs 為 0–1 */
export function quantiles(values, qs) {
  const s = [...values].sort((x, y) => x - y)
  return qs.map((q) => {
    if (!s.length) return NaN
    const pos = (s.length - 1) * q
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)
  })
}
export function histogram(values, { width, min, max }) {
  const bins = []
  for (let lo = min; lo < max; lo += width) bins.push({ lo, hi: lo + width, n: 0 })
  for (const v of values) {
    const idx = Math.min(bins.length - 1, Math.max(0, Math.floor((v - min) / width)))
    bins[idx].n++
  }
  return bins
}
export function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length)
  if (n < 3) return NaN
  const mx = mean(xs.slice(0, n))
  const my = mean(ys.slice(0, n))
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN
}
export function ranks(values) {
  const idx = values.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0])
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
export const spearman = (xs, ys) => pearson(ranks(xs), ranks(ys))
/** Spearman-Brown：把「奇數週 vs 偶數週」的相關換算成整體信度 */
export const spearmanBrown = (r) => (Number.isFinite(r) ? (2 * r) / (1 + r) : NaN)

/** 可重現的亂數（mulberry32），測「處理順序不影響結果」用 */
export function seededShuffle(arr, seed = 1) {
  let a = seed >>> 0
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// ── 全站週表現 P ───────────────────────────────────────────
/** 越低越好的類別（與 update_matchup_scores 的 _lower_is_better 相同） */
export const LOWER_IS_BETTER = new Set([
  'p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa',
  'b_k', 'b_cs', 'b_gidp', 'b_e',
])
/** 比率類：沒有打數／出局數時沒有意義，視為中性（對應既有的最低門檻精神；正式版門檻由 PR 4 定案） */
export const BATTER_RATE_COLS = new Set(['b_avg', 'b_obp', 'b_slg', 'b_ops'])
export const PITCHER_RATE_COLS = new Set(['p_era', 'p_whip', 'p_k/9', 'p_bb/9', 'p_h/9', 'p_k/bb', 'p_win%', 'p_obpa'])

/** 聯盟設定的類別文字（例如 "Home Runs (HR)"）→ 週統計欄位名；規則與 update_matchup_scores 相同 */
export function categoryColumn(type, text) {
  const m = String(text).trim().match(/\(([^)]+)\)$/)
  const abbrev0 = m ? m[1].toLowerCase() : ''
  if (type === 'batter') return 'b_' + abbrev0.replaceAll('+', '').replaceAll(' ', '')
  const abbrev = abbrev0.replaceAll('+', '').replaceAll(' ', '').replaceAll('/', '')
  if (abbrev === 'ip') return 'p_ip'
  if (abbrev === 'out') return 'p_outs'
  if (abbrev === 'kbb') return 'p_k/bb'
  if (abbrev === 'k9') return 'p_k/9'
  if (abbrev === 'bb9') return 'p_bb/9'
  if (abbrev === 'h9') return 'p_h/9'
  return 'p_' + abbrev
}

/** 一組樣本內的百分位（0–1，平手取平均名次，平均恰為 0.5）；items：[{ key, value }]，lowerBetter 時值越小越好 */
export function groupPercentiles(items, lowerBetter) {
  const n = items.length
  const out = new Map()
  if (n === 0) return out
  if (n === 1) {
    out.set(items[0].key, 0.5)
    return out
  }
  const goodness = items.map((it) => (lowerBetter ? -it.value : it.value))
  const r = ranks(goodness)
  items.forEach((it, i) => out.set(it.key, r[i] / (n - 1)))
  return out
}

/** 週起始日（YYYY-MM-DD）→ 日曆週序號的奇偶（0／1）：同一週一定落在同一組，與資料列順序無關（奇偶週信度用） */
export const weekParity = (ws) => Math.floor(Date.parse(`${ws}T00:00:00Z`) / (7 * 86400000)) % 2

/**
 * 同一位玩家同一週參加多個聯盟時，先依（玩家, 週起始日）彙總：該週的 P = 各球隊 P 的平均。
 * teamWeeks：該玩家的 [{ ws, P }]；回傳依 ws 排序的 [{ ws, P, teams }]。近期實力分與奇偶週信度都用這個結果。
 */
export function aggregateManagerWeeks(teamWeeks) {
  const by = new Map()
  for (const t of teamWeeks) {
    const e = by.get(t.ws) || { ws: t.ws, sum: 0, teams: 0 }
    e.sum += t.P
    e.teams++
    by.set(t.ws, e)
  }
  return [...by.values()]
    .sort((x, y) => (x.ws < y.ws ? -1 : x.ws > y.ws ? 1 : 0))
    .map((e) => ({ ws: e.ws, P: e.sum / e.teams, teams: e.teams }))
}

/** 實力分：近 n 週的平均 P 往 0.5 收縮後換成積分尺度（500 = 全站平均） */
export function skillPoints(avgP, weeks, prior = 4) {
  const a = 0.5 + (weeks / (weeks + prior)) * (avgP - 0.5)
  return START_RATING + (a - 0.5) * 400
}

/** 聯盟強度：成員實力分平均，再依成員數往 500 收縮；K 倍率 ±25% 上限 */
export function leagueStrength(memberSkillPoints, memberCount) {
  if (!memberSkillPoints.length) return { lsi: START_RATING, multiplier: 1 }
  const raw = mean(memberSkillPoints)
  const lsi = START_RATING + (memberCount / (memberCount + 4)) * (raw - START_RATING)
  const multiplier = 1 + Math.max(-0.25, Math.min(0.25, (lsi - START_RATING) / 400))
  return { lsi, multiplier }
}
