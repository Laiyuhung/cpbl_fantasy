import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RATING_DEFAULTS,
  TIERS,
  PROVISIONAL_TIER,
  expectedScore,
  matchScore,
  kFactor,
  settleMatchup,
  settleWeek,
  skillScore,
  lsi,
  kMultiplier,
  anchorPull,
  seasonRegression,
  tierOf,
} from '../src/lib/shared/rating.js'

const near = (actual, expected, tol = 0.01, msg = '') =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} 期望 ${expected}，實際 ${actual}`)

// 固定種子的亂數，測試可重現
const mulberry32 = (seed) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const shuffled = (arr, rnd) => {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const CAT = 'Head-to-Head'

// ---------- 預設值 ----------

test('RATING_DEFAULTS 與 issue #484 一致且不可被改動', () => {
  assert.equal(RATING_DEFAULTS.startRating, 500)
  assert.equal(RATING_DEFAULTS.scale, 200)
  assert.equal(RATING_DEFAULTS.kBase, 24)
  assert.equal(RATING_DEFAULTS.kProvisional, 36)
  assert.equal(RATING_DEFAULTS.provisionalGames, 10)
  assert.equal(RATING_DEFAULTS.playoffKMultiplier, 1.5)
  assert.equal(RATING_DEFAULTS.resultWeight, 0.7)
  assert.equal(RATING_DEFAULTS.shareWeight, 0.3)
  assert.equal(RATING_DEFAULTS.lsiShrinkN, 4)
  assert.equal(RATING_DEFAULTS.skillWindow, 4)
  assert.equal(RATING_DEFAULTS.skillShrinkN, 4)
  assert.equal(RATING_DEFAULTS.skillScale, 400)
  assert.equal(RATING_DEFAULTS.kMultiplierSpan, 400)
  assert.equal(RATING_DEFAULTS.kMultiplierCap, 0.25)
  assert.equal(RATING_DEFAULTS.anchorLambda, 0.1)
  assert.equal(RATING_DEFAULTS.seasonRetain, 0.75)
  assert.ok(Object.isFrozen(RATING_DEFAULTS))
})

// ---------- 預期勝率 ----------

test('expectedScore：同分 0.5、差 100 分強方約 76%、差 200 分約 91%、雙方加總為 1', () => {
  assert.equal(expectedScore(500, 500), 0.5)
  near(expectedScore(600, 500), 0.7597, 0.0005)
  near(expectedScore(500, 600), 0.2403, 0.0005)
  near(expectedScore(700, 500), 0.9091, 0.0005)
  assert.equal(expectedScore(540, 500) + expectedScore(500, 540), 1)
})

test('expectedScore：可覆寫刻度，非數字會丟錯', () => {
  assert.ok(expectedScore(540, 500, { scale: 400 }) < expectedScore(540, 500))
  assert.throws(() => expectedScore('540', 500), TypeError)
  assert.throws(() => expectedScore(540, NaN), TypeError)
})

// ---------- 實際成績 S ----------

test('matchScore：類別計分 0.7 勝負 + 0.3 類別比例', () => {
  near(matchScore({ scoringType: CAT, result: 'win', catShare: 0.7 }), 0.91, 1e-12)
  near(matchScore({ scoringType: CAT, result: 'win', catShare: 0.6 }), 0.88, 1e-12)
  near(matchScore({ scoringType: CAT, result: 'win', catShare: 1 }), 1, 1e-12)
  near(matchScore({ scoringType: CAT, result: 'loss', catShare: 0.4 }), 0.12, 1e-12)
  near(matchScore({ scoringType: CAT, result: 'loss', catShare: 0 }), 0, 1e-12)
  near(matchScore({ scoringType: CAT, result: 'tie', catShare: 0.5 }), 0.5, 1e-12)
})

test('matchScore：雙方的 S 加總為 1（同一場）', () => {
  const sa = matchScore({ scoringType: CAT, result: 'win', catShare: 0.7 })
  const sb = matchScore({ scoringType: CAT, result: 'loss', catShare: 0.3 })
  near(sa + sb, 1, 1e-12)
})

test('matchScore：Fantasy Points／One Win 只看勝負，忽略 catShare', () => {
  for (const scoringType of ['Head-to-Head Fantasy Points', 'Head-to-Head One Win']) {
    assert.equal(matchScore({ scoringType, result: 'win', catShare: 0.1 }), 1)
    assert.equal(matchScore({ scoringType, result: 'loss', catShare: 0.9 }), 0)
    assert.equal(matchScore({ scoringType, result: 'tie' }), 0.5)
  }
})

test('matchScore：類別計分沒給 catShare 時只看勝負；參數不合法會丟錯', () => {
  assert.equal(matchScore({ scoringType: CAT, result: 'win' }), 1)
  assert.equal(matchScore({ scoringType: CAT, result: 'win', catShare: null }), 1)
  assert.throws(() => matchScore({ scoringType: CAT, result: 'draw', catShare: 0.5 }), RangeError)
  assert.throws(() => matchScore({ scoringType: CAT, result: 'win', catShare: 1.2 }), RangeError)
  assert.throws(() => matchScore({ scoringType: CAT, result: 'win', catShare: -0.1 }), RangeError)
  assert.throws(() => matchScore({ scoringType: CAT, result: 'win', catShare: NaN }), TypeError)
})

test('matchScore：可覆寫權重', () => {
  near(matchScore({ scoringType: CAT, result: 'win', catShare: 0.5 }, { resultWeight: 0.5, shareWeight: 0.5 }), 0.75, 1e-12)
})

// ---------- K ----------

test('kFactor：基本 24、定位期 36、雙方不同取平均、季後賽 ×1.5、再乘 LSI 倍率', () => {
  assert.equal(kFactor({ gamesA: 20, gamesB: 20 }), 24)
  assert.equal(kFactor({ gamesA: 0, gamesB: 0 }), 36)
  assert.equal(kFactor({ gamesA: 5, gamesB: 20 }), 30)
  assert.equal(kFactor({ gamesA: 20, gamesB: 5 }), 30)
  assert.equal(kFactor({ gamesA: 20, gamesB: 20, playoff: true }), 36)
  assert.equal(kFactor({ gamesA: 20, gamesB: 20, lsiMultiplier: 1.25 }), 30)
  assert.equal(kFactor({ gamesA: 5, gamesB: 20, playoff: true, lsiMultiplier: 0.8 }), 30 * 1.5 * 0.8)
})

test('kFactor：第 10 場起算已脫離定位期（前 10 場已結算 = 場數 0–9）', () => {
  assert.equal(kFactor({ gamesA: 9, gamesB: 9 }), 36)
  assert.equal(kFactor({ gamesA: 10, gamesB: 10 }), 24)
})

test('kFactor：可覆寫常數', () => {
  assert.equal(kFactor({ gamesA: 20, gamesB: 20 }, { kBase: 10 }), 10)
  assert.equal(kFactor({ gamesA: 0, gamesB: 0 }, { kProvisional: 50 }), 50)
  assert.equal(kFactor({ gamesA: 3, gamesB: 3 }, { provisionalGames: 2 }), 24)
  assert.equal(kFactor({ gamesA: 20, gamesB: 20, playoff: true }, { playoffKMultiplier: 2 }), 48)
  assert.throws(() => kFactor({ gamesA: 'x', gamesB: 1 }), TypeError)
})

// ---------- 單場結算：issue 對照表 ----------

test('settleMatchup：issue #484 對照表（K = 24，LSI 中性）', () => {
  const base = { gamesA: 20, gamesB: 20, scoringType: CAT }
  const row = (rb, result, catShare) => settleMatchup({ ...base, ratingA: 500, ratingB: rb, result, catShare }).deltaA
  assert.equal(row(500, 'win', 1), 12)
  near(row(500, 'win', 0.6), 9.12, 1e-9)
  near(row(560, 'win', 1), 16, 0.05)
  near(row(560, 'loss', 0), -8, 0.05)
  near(row(440, 'loss', 0), -16, 0.05)
})

test('settleMatchup：雙方 Δ 恰好相反（K 不同的兩人、含和局、多組隨機分數）', () => {
  const rnd = mulberry32(7)
  const results = ['win', 'tie', 'loss']
  for (let i = 0; i < 500; i++) {
    const r = settleMatchup({
      ratingA: 300 + rnd() * 400,
      ratingB: 300 + rnd() * 400,
      gamesA: Math.floor(rnd() * 25),
      gamesB: Math.floor(rnd() * 25),
      scoringType: CAT,
      result: results[Math.floor(rnd() * 3)],
      catShare: rnd(),
      playoff: rnd() < 0.3,
      lsiMultiplier: 0.75 + rnd() * 0.5,
    })
    assert.equal(r.deltaB, 0 - r.deltaA, '逐位元相反')
    assert.equal(r.deltaA + r.deltaB, 0)
  }
})

test('settleMatchup：新人（K=36）對老手（K=24），雙方都用平均 K=30', () => {
  const r = settleMatchup({ ratingA: 500, ratingB: 500, gamesA: 0, gamesB: 50, scoringType: CAT, result: 'win', catShare: 1 })
  assert.equal(r.k, 30)
  assert.equal(r.deltaA, 15)
  assert.equal(r.deltaB, -15)
})

test('settleMatchup：同分和局 Δ 為 +0（不是 −0），預期值與 S 對稱', () => {
  const r = settleMatchup({ ratingA: 500, ratingB: 500, gamesA: 20, gamesB: 20, scoringType: CAT, result: 'tie', catShare: 0.5 })
  assert.ok(Object.is(r.deltaA, 0))
  assert.ok(Object.is(r.deltaB, 0))
  assert.equal(r.expectedA + r.expectedB, 1)
  assert.equal(r.scoreA + r.scoreB, 1)
})

test('settleMatchup：Fantasy Points 與 One Win 只看勝負', () => {
  for (const scoringType of ['Head-to-Head Fantasy Points', 'Head-to-Head One Win']) {
    const r = settleMatchup({ ratingA: 500, ratingB: 500, gamesA: 20, gamesB: 20, scoringType, result: 'win', catShare: 0.1 })
    assert.equal(r.scoreA, 1)
    assert.equal(r.deltaA, 12)
  }
})

// ---------- 範例一：Alice／Bob／Carol ----------

test('issue #484 範例：Alice 同週兩場都贏（週初 540）', () => {
  const k1 = kMultiplier(511.25)
  const k2 = kMultiplier(470)
  near(24 * k1, 24.675, 1e-9)
  near(24 * k2, 22.2, 1e-9)
  const week = settleWeek({
    ratings: { alice: 540, bob: 520, carol: 580 },
    games: { alice: 20, bob: 20, carol: 20 },
    matchups: [
      { a: 'alice', b: 'bob', scoringType: CAT, result: 'win', catShare: 0.7, lsiMultiplier: k1 },
      { a: 'alice', b: 'carol', scoringType: CAT, result: 'win', catShare: 0.6, lsiMultiplier: k2 },
    ],
  })
  near(week.results[0].expectedA, 0.557, 0.0005)
  near(week.results[0].deltaA, 8.7, 0.01)
  near(week.results[1].expectedA, 0.387, 0.0005)
  near(week.results[1].deltaA, 10.95, 0.01)
  near(week.ratings.alice, 559.65, 0.01)
  near(week.ratings.bob, 520 - 8.7, 0.01)
  near(week.ratings.carol, 569.05, 0.01)
  assert.deepEqual(week.games, { alice: 22, bob: 21, carol: 21 })

  // 錨點拉回（此範例沒有扣平均）：Alice 實力分 520、Bob 505
  const pull = anchorPull({ ratings: { alice: 540, bob: 520 }, skills: { alice: 520, bob: 505 }, centered: false })
  near(pull.alice, -2, 1e-9)
  near(pull.bob, -1.5, 1e-9)
  near(week.ratings.alice + pull.alice, 557.65, 0.01)
  near(week.ratings.bob + pull.bob, 509.8, 0.01)
})

test('issue #484 範例：Alice 輸給 440 分的 Dave 3:7，約 −16.5', () => {
  const r = settleMatchup({
    ratingA: 540,
    ratingB: 440,
    gamesA: 20,
    gamesB: 20,
    scoringType: CAT,
    result: 'loss',
    catShare: 0.3,
    lsiMultiplier: kMultiplier(511.25),
  })
  near(r.deltaA, -16.5, 0.05)
})

// ---------- 範例二：Eve／Frank ----------

test('issue #484 範例：Eve（戰績 480、實力 530）4:6 輸給 Frank（510、500）', () => {
  assert.equal(skillScore({ weeklyPercentiles: [0.65, 0.65, 0.65, 0.65] }), 530)
  const k = kMultiplier(520)
  near(25.2, 24 * k, 1e-9)
  const week = settleWeek({
    ratings: { eve: 480, frank: 510 },
    games: { eve: 20, frank: 20 },
    matchups: [{ a: 'eve', b: 'frank', scoringType: CAT, result: 'loss', catShare: 0.4, lsiMultiplier: k }],
  })
  near(week.deltas.eve, -7.42, 0.01)
  near(week.deltas.frank, 7.42, 0.01)
  const pull = anchorPull({ ratings: { eve: 480, frank: 510 }, skills: { eve: 530, frank: 500 }, centered: false })
  near(pull.eve, 5, 1e-9)
  near(pull.frank, -1, 1e-9)
  near(week.ratings.eve + pull.eve, 477.58, 0.01)
  near(week.ratings.frank + pull.frank, 516.42, 0.01)
})

// ---------- 同週結算 ----------

const WEEK_RATINGS = { a: 520, b: 480, c: 610, d: 455, e: 500, f: 540 }
const WEEK_GAMES = { a: 20, b: 4, c: 33, d: 12, e: 0, f: 9 }
const WEEK_MATCHUPS = [
  { a: 'a', b: 'b', scoringType: CAT, result: 'win', catShare: 0.7, lsiMultiplier: 1.1 },
  { a: 'a', b: 'c', scoringType: CAT, result: 'loss', catShare: 0.4 },
  { a: 'c', b: 'd', scoringType: 'Head-to-Head Fantasy Points', result: 'win' },
  { a: 'e', b: 'f', scoringType: CAT, result: 'tie', catShare: 0.5, playoff: true },
  { a: 'b', b: 'e', scoringType: 'Head-to-Head One Win', result: 'loss', lsiMultiplier: 0.9 },
  { a: 'f', b: 'a', scoringType: CAT, result: 'win', catShare: 0.55 },
  { a: 'd', b: 'f', scoringType: CAT, result: 'loss', catShare: 0.2, playoff: true, lsiMultiplier: 1.2 },
  { a: 'c', b: 'b', scoringType: CAT, result: 'win', catShare: 0.9 },
]

test('settleWeek：結果與對戰處理順序無關（打亂 100 次，逐位元相同）', () => {
  const baseline = settleWeek({ ratings: WEEK_RATINGS, games: WEEK_GAMES, matchups: WEEK_MATCHUPS })
  const rnd = mulberry32(2026)
  for (let i = 0; i < 100; i++) {
    const w = settleWeek({ ratings: WEEK_RATINGS, games: WEEK_GAMES, matchups: shuffled(WEEK_MATCHUPS, rnd) })
    assert.deepEqual(w.deltas, baseline.deltas)
    assert.deepEqual(w.ratings, baseline.ratings)
    assert.deepEqual(w.games, baseline.games)
  }
})

test('settleWeek：同週每場都用週初戰績分（不滾動）', () => {
  const w = settleWeek({
    ratings: { x: 500, y: 500, z: 500 },
    games: { x: 20, y: 20, z: 20 },
    matchups: [
      { a: 'x', b: 'y', scoringType: CAT, result: 'win', catShare: 1 },
      { a: 'x', b: 'z', scoringType: CAT, result: 'win', catShare: 1 },
    ],
  })
  // 兩場對手都是週初的 500，所以兩場各 +12；若滾動更新，第二場的預期勝率會改變
  assert.equal(w.results[0].deltaA, 12)
  assert.equal(w.results[1].deltaA, 12)
  assert.equal(w.deltas.x, 24)
  assert.equal(w.ratings.x, 524)
})

test('settleWeek：一週的 Δ 加總為 0，輸入的物件不會被改動，沒對戰的人不變', () => {
  const ratings = { ...WEEK_RATINGS, idle: 500 }
  const games = { ...WEEK_GAMES, idle: 3 }
  const ratingsCopy = { ...ratings }
  const gamesCopy = { ...games }
  const w = settleWeek({ ratings, games, matchups: WEEK_MATCHUPS })
  near(Object.values(w.deltas).reduce((s, d) => s + d, 0), 0, 1e-12)
  assert.deepEqual(ratings, ratingsCopy)
  assert.deepEqual(games, gamesCopy)
  assert.equal(w.ratings.idle, 500)
  assert.equal(w.games.idle, 3)
  assert.equal(w.deltas.idle, undefined)
})

test('settleWeek：沒給場數視為 0（定位期）；自己打自己或找不到玩家會丟錯', () => {
  const w = settleWeek({
    ratings: { x: 500, y: 500 },
    matchups: [{ a: 'x', b: 'y', scoringType: CAT, result: 'win', catShare: 1 }],
  })
  assert.equal(w.results[0].k, 36)
  assert.deepEqual(w.games, { x: 1, y: 1 })
  assert.throws(() => settleWeek({ ratings: { x: 500 }, matchups: [{ a: 'x', b: 'x', result: 'win' }] }), RangeError)
  assert.throws(() => settleWeek({ ratings: { x: 500 }, matchups: [{ a: 'x', b: 'nobody', result: 'win' }] }), RangeError)
})

// ---------- 實力分 ----------

test('skillScore：沒資料是 500；n=4 平均 0.6 → 520；n=1 → 508', () => {
  assert.equal(skillScore({ weeklyPercentiles: [] }), 500)
  assert.equal(skillScore({ weeklyPercentiles: [0.6, 0.6, 0.6, 0.6] }), 520)
  near(skillScore({ weeklyPercentiles: [0.6] }), 508, 1e-9)
  assert.equal(skillScore({ weeklyPercentiles: [0.5, 0.5] }), 500)
})

test('skillScore：只取最近 4 週，可覆寫窗口與刻度', () => {
  assert.equal(skillScore({ weeklyPercentiles: [0.9, 0.9, 0.5, 0.5, 0.5, 0.5] }), 500)
  near(skillScore({ weeklyPercentiles: [0.9, 0.9, 0.5, 0.5, 0.5, 0.5] }, { skillWindow: 6 }), 500 + (6 / 10) * (0.6333333333 - 0.5) * 400, 1e-6)
  assert.equal(skillScore({ weeklyPercentiles: [0.6, 0.6, 0.6, 0.6] }, { skillScale: 200 }), 510)
  assert.throws(() => skillScore({ weeklyPercentiles: [0.5, 'x'] }), TypeError)
})

// ---------- LSI 與 K 倍率 ----------

test('lsi：依成員數往 500 收縮（2 人盟約 1/3、10 人盟約 71%）', () => {
  near(lsi({ memberSkillScores: [600, 600] }), 533.3333333, 1e-6)
  near(lsi({ memberSkillScores: Array(10).fill(600) }), 571.4285714, 1e-6)
  assert.equal(lsi({ memberSkillScores: [] }), 500)
  assert.equal(lsi({ memberSkillScores: [500, 500, 500] }), 500)
  near(lsi({ memberSkillScores: [400, 400] }), 466.6666667, 1e-6)
})

test('lsi：可覆寫收縮強度', () => {
  near(lsi({ memberSkillScores: [600, 600] }, { lsiShrinkN: 0 }), 600, 1e-9)
})

test('kMultiplier：中性 1、上下限 ±25%、中間線性', () => {
  assert.equal(kMultiplier(500), 1)
  assert.equal(kMultiplier(600), 1.25)
  assert.equal(kMultiplier(700), 1.25)
  assert.equal(kMultiplier(400), 0.75)
  assert.equal(kMultiplier(300), 0.75)
  assert.equal(kMultiplier(450), 0.875)
  near(kMultiplier(511.25), 1.028125, 1e-12)
  assert.equal(kMultiplier(700, { kMultiplierCap: 0.5 }), 1.5)
  assert.throws(() => kMultiplier(undefined), TypeError)
})

// ---------- 錨點拉回 ----------

test('anchorPull：預設扣掉平均，總和為 0；單人、空集合不出錯', () => {
  const ratings = { a: 540, b: 520, c: 480, d: 500 }
  const skills = { a: 520, b: 505, c: 530, d: 470 }
  const raw = anchorPull({ ratings, skills, centered: false })
  const centered = anchorPull({ ratings, skills })
  const sumOf = (o) => Object.values(o).reduce((s, v) => s + v, 0)
  assert.ok(Math.abs(sumOf(centered)) < 1e-12)
  const mean = sumOf(raw) / 4
  for (const id of Object.keys(raw)) near(centered[id], raw[id] - mean, 1e-12)
  assert.deepEqual(anchorPull({ ratings: { a: 500 }, skills: { a: 530 } }), { a: 0 })
  assert.deepEqual(anchorPull({ ratings: {}, skills: {} }), {})
})

test('anchorPull：沒有實力分的玩家不動、不參與平均；可覆寫 λ', () => {
  const pull = anchorPull({ ratings: { a: 500, b: 500, c: 500 }, skills: { a: 600, b: 400 } })
  assert.deepEqual(Object.keys(pull).sort(), ['a', 'b'])
  near(pull.a + pull.b, 0, 1e-12)
  assert.equal(anchorPull({ ratings: { a: 500 }, skills: { a: 600 }, centered: false }).a, 10)
  assert.equal(anchorPull({ ratings: { a: 500 }, skills: { a: 600 }, lambda: 0.5, centered: false }).a, 50)
  assert.equal(anchorPull({ ratings: { a: 500 }, skills: { a: 600 } }, { anchorLambda: 0.2 }).a, 0)
  assert.equal(anchorPull({ ratings: { a: 500 }, skills: { a: 600 }, centered: false }, { anchorLambda: 0.2 }).a, 20)
})

test('anchorPull：結果與物件鍵順序無關', () => {
  const ratings = { a: 540, b: 520, c: 480, d: 500, e: 505 }
  const skills = { a: 520, b: 505, c: 530, d: 470, e: 515 }
  const reversed = (o) => Object.fromEntries(Object.entries(o).reverse())
  assert.deepEqual(anchorPull({ ratings, skills }), anchorPull({ ratings: reversed(ratings), skills: reversed(skills) }))
})

// ---------- 季末拉回 ----------

test('seasonRegression：往 500 拉回 25%', () => {
  assert.equal(seasonRegression(700), 650)
  assert.equal(seasonRegression(500), 500)
  assert.equal(seasonRegression(300), 350)
  assert.equal(seasonRegression(700, { seasonRetain: 0.5 }), 600)
  assert.throws(() => seasonRegression(NaN), TypeError)
})

// ---------- 等級 ----------

test('tierOf：分數段邊界', () => {
  const at = (r) => tierOf(r, 20).key
  assert.equal(at(0), 'bronze')
  assert.equal(at(449.99), 'bronze')
  assert.equal(at(450), 'silver')
  assert.equal(at(549.99), 'silver')
  assert.equal(at(550), 'gold')
  assert.equal(at(649.99), 'gold')
  assert.equal(at(650), 'platinum')
  assert.equal(at(749.99), 'platinum')
  assert.equal(at(750), 'diamond')
  assert.equal(at(2000), 'diamond')
  assert.equal(at(-50), 'bronze')
})

test('tierOf：沒有定位期——新帳號（0 場）500 就是白銀，任何場數都回真實等級；只有 placementGames 設大於 0 才會有「定位中」', () => {
  assert.equal(RATING_DEFAULTS.placementGames, 0)
  assert.equal(tierOf(500, 0).name, '白銀')
  assert.equal(tierOf(500, 10).name, '白銀')
  assert.equal(tierOf(800, 0).name, '鑽石')
  assert.equal(tierOf(800, 9).name, '鑽石')
  assert.notEqual(tierOf(800, 9), PROVISIONAL_TIER)
  assert.equal(tierOf(800, 10).name, '鑽石')
  // 前 10 場只影響 K（加減分幅度），不影響等級顯示
  assert.equal(RATING_DEFAULTS.provisionalGames, 10)
  assert.equal(kFactor({ gamesA: 0, gamesB: 0 }), RATING_DEFAULTS.kProvisional)
  // 要開回定位期只需把 placementGames 設大於 0（保留機制）
  assert.equal(tierOf(800, 3, { placementGames: 5 }), PROVISIONAL_TIER)
  assert.equal(tierOf(800, 5, { placementGames: 5 }).name, '鑽石')
})

test('tierOf：等級表含 key／中文名／順序，由低到高；可替換分數段', () => {
  assert.deepEqual(TIERS.map((t) => t.name), ['青銅', '白銀', '黃金', '白金', '鑽石'])
  assert.deepEqual(TIERS.map((t) => t.order), [1, 2, 3, 4, 5])
  for (let i = 1; i < TIERS.length; i++) assert.ok(TIERS[i].min > TIERS[i - 1].min)
  assert.equal(PROVISIONAL_TIER.order, 0)
  const custom = [
    { key: 'low', name: '低', order: 1, min: -Infinity },
    { key: 'high', name: '高', order: 2, min: 520 },
  ]
  assert.equal(tierOf(519, 20, { tiers: custom }).key, 'low')
  assert.equal(tierOf(520, 20, { tiers: custom }).key, 'high')
})

// ---------- 守恆：多週隨機模擬 ----------

test('守恆：多週模擬（新人加入、定位期、季後賽、錨點拉回加扣平均、季末拉回），總和恆為 500 × 人數', () => {
  const rnd = mulberry32(20261228)
  const SCORING = [CAT, 'Head-to-Head Fantasy Points', 'Head-to-Head One Win']
  const RESULTS = ['win', 'tie', 'loss']
  const OPPOSITE = { win: 'loss', loss: 'win', tie: 'tie' }
  let ratings = {}
  let games = {}
  let count = 0
  const addPlayers = (n) => {
    for (let i = 0; i < n; i++) {
      const id = `p${count++}`
      ratings[id] = RATING_DEFAULTS.startRating
      games[id] = 0
    }
  }
  const total = () => Object.values(ratings).reduce((s, v) => s + v, 0)
  addPlayers(30)
  let mixedProvisional = 0
  let playoffs = 0

  for (let week = 1; week <= 40; week++) {
    addPlayers(2)
    const matchups = []
    // 每人至少一場；再讓一半的人多打第二場（模擬同時在兩個聯盟）
    const rounds = [shuffled(Object.keys(ratings), rnd)]
    rounds.push(shuffled(Object.keys(ratings), rnd).slice(0, Math.floor(count / 2)))
    for (const order of rounds) {
      for (let i = 0; i + 1 < order.length; i += 2) {
        const result = RESULTS[Math.floor(rnd() * 3)]
        const playoff = rnd() < 0.2
        if (playoff) playoffs++
        if ((games[order[i]] < 10) !== (games[order[i + 1]] < 10)) mixedProvisional++
        matchups.push({
          a: order[i],
          b: order[i + 1],
          scoringType: SCORING[Math.floor(rnd() * 3)],
          result,
          catShare: result === 'win' ? 0.5 + rnd() * 0.5 : result === 'loss' ? rnd() * 0.5 : 0.5,
          playoff,
          lsiMultiplier: 0.75 + rnd() * 0.5,
        })
      }
    }
    const w = settleWeek({ ratings, games, matchups })
    // 逐場檢查：雙方 Δ 相反、S 加總為 1
    for (const r of w.results) {
      assert.equal(r.deltaA + r.deltaB, 0)
      near(r.scoreA + r.scoreB, 1, 1e-12)
    }
    ratings = w.ratings
    games = w.games
    assert.ok(Math.abs(total() - 500 * count) < 1e-9, `第 ${week} 週對戰後總和偏離：${total() - 500 * count}`)

    const skills = {}
    for (const id of Object.keys(ratings)) skills[id] = 400 + rnd() * 200
    const pull = anchorPull({ ratings, skills })
    for (const id of Object.keys(pull)) ratings[id] += pull[id]
    assert.ok(Math.abs(total() - 500 * count) < 1e-9, `第 ${week} 週錨點拉回後總和偏離：${total() - 500 * count}`)

    if (week % 20 === 0) {
      for (const id of Object.keys(ratings)) ratings[id] = seasonRegression(ratings[id])
      assert.ok(Math.abs(total() - 500 * count) < 1e-9, `第 ${week} 週季末拉回後總和偏離`)
    }
  }
  assert.ok(mixedProvisional > 50, `模擬要包含新人對老手的對戰：${mixedProvisional}`)
  assert.ok(playoffs > 50, `模擬要包含季後賽：${playoffs}`)
  assert.equal(count, 30 + 2 * 40)
  // 分數確實有散開，不是全部停在 500
  const spread = Math.max(...Object.values(ratings)) - Math.min(...Object.values(ratings))
  assert.ok(spread > 40, `分數應散開：${spread}`)
})
