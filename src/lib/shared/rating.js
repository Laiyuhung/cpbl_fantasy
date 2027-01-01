// 玩家積分（issue #484）的純函式：不碰資料庫、不讀時間，輸入什麼就算什麼。
//
// 名詞：
// - 戰績分：靠對戰輸贏累積的分數，新帳號 500。
// - 實力分：只看球隊在全站共同尺度上的近期表現，500 代表全站平均。
// - LSI：聯盟成員實力分的平均（依成員數往 500 收縮），用來縮放 K。
//
// 守恆：同一場對戰雙方的 Δ 恰好相反（K 雙方相同）、錨點拉回扣掉平均後總和為 0，
// 所以所有已參賽帳號的戰績分總和恆為 500 × 人數。

export const RATING_DEFAULTS = Object.freeze({
  startRating: 500,
  // 預期勝率的刻度：差 100 分時強方預期勝率約 76%、差 200 分約 91%（一般 Elo 是 400，這裡起跳分數小一半）
  scale: 200,
  kBase: 24,
  kProvisional: 36,
  // 前 10 場已結算對戰 K 較大（kProvisional），讓新玩家的分數較快貼近實力；這只影響加減分幅度，不再影響等級與排行的顯示
  provisionalGames: 10,
  // 等級從第 1 天就顯示：已結算場數 < placementGames 才算「定位中」（維護者 2027-01-01 決定設為 0：每個人一開始就有積分與等級）
  placementGames: 0,
  // 全站排行榜：至少完成幾場已結算對戰才上榜（0 場的人分數都是起始分，排名沒有意義）
  // 全站榜至少完成幾場才上榜（預設 1：避免大量沒打過的帳號以同分占榜）。
  // 注意：全站榜只查 manager_ratings；改成 0 也只會讓「有紀錄、0 場」的人上榜，沒有紀錄的帳號要另外補齊（#550 審查）。
  leaderboardMinGames: 1,
  playoffKMultiplier: 1.5,
  // 類別計分的實際成績 S = 勝負 × resultWeight + 類別得分比例 × shareWeight
  resultWeight: 0.7,
  shareWeight: 0.3,
  // LSI 與實力分的小樣本收縮：n / (n + shrinkN)
  lsiShrinkN: 4,
  skillWindow: 4,
  skillShrinkN: 4,
  skillScale: 400,
  // K 倍率 = 1 + clamp((LSI − 500) / kMultiplierSpan, −kMultiplierCap, +kMultiplierCap)
  kMultiplierSpan: 400,
  kMultiplierCap: 0.25,
  anchorLambda: 0.1,
  // 季末往 500 拉回 25%（保留 75%）
  seasonRetain: 0.75,
})

// 暫定分數段，之後依乾跑歷史資料的分布調整（只改這張表即可）。
// min 是該級的下限（含），由低到高排列。顏色與圖示之後在前端元件處理。
export const TIERS = Object.freeze([
  Object.freeze({ key: 'bronze', name: '青銅', order: 1, min: -Infinity }),
  Object.freeze({ key: 'silver', name: '白銀', order: 2, min: 450 }),
  Object.freeze({ key: 'gold', name: '黃金', order: 3, min: 550 }),
  Object.freeze({ key: 'platinum', name: '白金', order: 4, min: 650 }),
  Object.freeze({ key: 'diamond', name: '鑽石', order: 5, min: 750 }),
])

export const PROVISIONAL_TIER = Object.freeze({ key: 'provisional', name: '定位中', order: 0, min: null })

// 只有 Head-to-Head（類別計分）看類別比分；Fantasy Points、One Win 只看勝負。
const CATEGORY_SCORING_TYPE = 'Head-to-Head'

const withDefaults = (opts) => (opts ? { ...RATING_DEFAULTS, ...opts } : RATING_DEFAULTS)

const assertFinite = (value, name) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} 必須是有限數字：${value}`)
  }
}

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value))

// 預期勝率：ra 對 rb 的預期得分（0–1）。
export function expectedScore(ra, rb, opts) {
  const { scale } = withDefaults(opts)
  assertFinite(ra, 'ra')
  assertFinite(rb, 'rb')
  return 1 / (1 + 10 ** ((rb - ra) / scale))
}

const RESULT_VALUE = { win: 1, tie: 0.5, loss: 0 }

// 實際成績 S（A 方視角）。result：'win' | 'tie' | 'loss'；catShare：A 方類別得分比例 0–1
// （和局類別算一半）。非類別計分、或沒給 catShare 時，S 只等於勝負。
export function matchScore({ scoringType, result, catShare }, opts) {
  const { resultWeight, shareWeight } = withDefaults(opts)
  const base = RESULT_VALUE[result]
  if (base === undefined) throw new RangeError(`result 必須是 win／tie／loss：${result}`)
  if (scoringType !== CATEGORY_SCORING_TYPE || catShare === undefined || catShare === null) return base
  assertFinite(catShare, 'catShare')
  if (catShare < 0 || catShare > 1) throw new RangeError(`catShare 必須在 0–1：${catShare}`)
  return resultWeight * base + shareWeight * catShare
}

// 這一場對戰的 K。決定：雙方 K 不同（一方在定位期）時取「平均」，
// 同一場雙方用同一個 K，Δ 才會恰好相反、總分守恆。之後再乘季後賽與聯盟強度倍率。
export function kFactor({ gamesA, gamesB, playoff = false, lsiMultiplier = 1 }, opts) {
  const o = withDefaults(opts)
  assertFinite(gamesA, 'gamesA')
  assertFinite(gamesB, 'gamesB')
  assertFinite(lsiMultiplier, 'lsiMultiplier')
  const kOf = (games) => (games < o.provisionalGames ? o.kProvisional : o.kBase)
  const k = (kOf(gamesA) + kOf(gamesB)) / 2
  return k * (playoff ? o.playoffKMultiplier : 1) * lsiMultiplier
}

// 單場對戰結算。deltaB 一律由 deltaA 取負得到（0 − deltaA，避免 −0），
// 不各自重算，這樣浮點誤差也不會讓兩人的加減不一致。
export function settleMatchup(
  { ratingA, ratingB, gamesA, gamesB, scoringType, result, catShare, playoff = false, lsiMultiplier = 1 },
  opts,
) {
  const expectedA = expectedScore(ratingA, ratingB, opts)
  const scoreA = matchScore({ scoringType, result, catShare }, opts)
  const k = kFactor({ gamesA, gamesB, playoff, lsiMultiplier }, opts)
  const deltaA = k * (scoreA - expectedA)
  return { expectedA, expectedB: 1 - expectedA, scoreA, scoreB: 1 - scoreA, k, deltaA, deltaB: 0 - deltaA }
}

// 同一週的結算。所有對戰都用「週初」的戰績分與場數計算，不滾動更新，
// 所以結果和對戰的處理順序無關；一位玩家同週多場對戰（例如兩個聯盟）的 Δ 累加。
// 為了讓浮點加總也與順序無關，每位玩家的 Δ 先排序再相加。
//
// ratings、games 是 { 玩家id: 數字 } 的物件；matchups 每筆：
//   { a, b, scoringType, result（a 的視角）, catShare, playoff, lsiMultiplier }
// 回傳 { deltas, ratings（週末，尚未做錨點拉回）, games（場數 +1）, results（逐場明細，順序同輸入）}
export function settleWeek({ ratings, games = {}, matchups }, opts) {
  const parts = {}
  const results = []
  const nextGames = { ...games }
  for (const m of matchups) {
    if (m.a === m.b) throw new RangeError(`玩家不能和自己對戰：${m.a}`)
    for (const id of [m.a, m.b]) {
      if (!(id in ratings)) throw new RangeError(`找不到玩家的週初戰績分：${id}`)
    }
    const gamesA = games[m.a] ?? 0
    const gamesB = games[m.b] ?? 0
    const r = settleMatchup(
      {
        ratingA: ratings[m.a],
        ratingB: ratings[m.b],
        gamesA,
        gamesB,
        scoringType: m.scoringType,
        result: m.result,
        catShare: m.catShare,
        playoff: m.playoff,
        lsiMultiplier: m.lsiMultiplier,
      },
      opts,
    )
    results.push(r)
    ;(parts[m.a] ||= []).push(r.deltaA)
    ;(parts[m.b] ||= []).push(r.deltaB)
    nextGames[m.a] = (nextGames[m.a] ?? 0) + 1
    nextGames[m.b] = (nextGames[m.b] ?? 0) + 1
  }
  const deltas = {}
  const nextRatings = { ...ratings }
  for (const id of Object.keys(parts)) {
    let sum = 0
    for (const d of [...parts[id]].sort((x, y) => x - y)) sum += d
    deltas[id] = sum
    nextRatings[id] = ratings[id] + sum
  }
  return { deltas, ratings: nextRatings, games: nextGames, results }
}

// 實力分（500 為全站平均）：近 skillWindow 週的球隊週表現 P（0–1，0.5 為全站平均）取平均，
// 再依樣本數往 0.5 收縮：A = 0.5 + n/(n+4) × (平均P − 0.5)，實力分 = 500 + (A − 0.5) × 400。
// weeklyPercentiles 由舊到新；沒有資料（n = 0）時等於 500。
export function skillScore({ weeklyPercentiles }, opts) {
  const o = withDefaults(opts)
  const recent = weeklyPercentiles.slice(-o.skillWindow)
  for (const p of recent) assertFinite(p, 'weeklyPercentiles 的值')
  const n = recent.length
  if (n === 0) return o.startRating
  const mean = recent.reduce((s, p) => s + p, 0) / n
  const a = 0.5 + (n / (n + o.skillShrinkN)) * (mean - 0.5)
  return o.startRating + (a - 0.5) * o.skillScale
}

// 聯盟強度：成員實力分平均，再依成員數往 500 收縮（2 人盟約採信 1/3、10 人盟約 71%）。
export function lsi({ memberSkillScores }, opts) {
  const o = withDefaults(opts)
  const n = memberSkillScores.length
  if (n === 0) return o.startRating
  for (const s of memberSkillScores) assertFinite(s, 'memberSkillScores 的值')
  const mean = memberSkillScores.reduce((s, v) => s + v, 0) / n
  return o.startRating + (n / (n + o.lsiShrinkN)) * (mean - o.startRating)
}

// K 倍率：強聯盟最多 +25%，弱聯盟最多 −25%。傳入的是已收縮的 LSI。
export function kMultiplier(lsiValue, opts) {
  const o = withDefaults(opts)
  assertFinite(lsiValue, 'lsiValue')
  return 1 + clamp((lsiValue - o.startRating) / o.kMultiplierSpan, -o.kMultiplierCap, o.kMultiplierCap)
}

// 錨點拉回：每位玩家 λ × (實力分 − 戰績分)。centered（預設開）會再扣掉
// 「所有被拉回的人」的平均拉回量，讓總和恰為 0，戰績分總和才守恆。
// 只處理 ratings 與 skills 都有的玩家，其餘不動（回傳裡沒有他們）。
export function anchorPull({ ratings, skills, lambda, centered = true }, opts) {
  const o = withDefaults(opts)
  const lam = lambda ?? o.anchorLambda
  const ids = Object.keys(ratings).filter((id) => id in skills)
  const raw = {}
  for (const id of ids) raw[id] = lam * (skills[id] - ratings[id])
  if (!centered || ids.length === 0) return raw
  // 排序後再加總，避免結果依賴物件的鍵順序
  let total = 0
  for (const v of ids.map((id) => raw[id]).sort((x, y) => x - y)) total += v
  const mean = total / ids.length
  const pulled = {}
  for (const id of ids) pulled[id] = raw[id] - mean
  return pulled
}

// 季末往 500 拉回（預設保留 75%）。平均為 500 時總和不變。
export function seasonRegression(rating, opts) {
  const o = withDefaults(opts)
  assertFinite(rating, 'rating')
  return o.startRating + o.seasonRetain * (rating - o.startRating)
}

// 等級：已結算場數 < placementGames 才回傳 PROVISIONAL_TIER（預設 0，所以一律有等級）；
// 否則由高到低找第一個 min <= rating 的等級。tiers 可替換（之後依分布調整）。
export function tierOf(rating, gamesPlayed, opts) {
  const o = withDefaults(opts)
  const tiers = opts?.tiers ?? TIERS
  assertFinite(rating, 'rating')
  assertFinite(gamesPlayed, 'gamesPlayed')
  if (gamesPlayed < o.placementGames) return PROVISIONAL_TIER
  for (let i = tiers.length - 1; i >= 0; i--) {
    if (rating >= tiers[i].min) return tiers[i]
  }
  return tiers[0]
}
