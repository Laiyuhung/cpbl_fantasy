import test from 'node:test'
import assert from 'node:assert/strict'
import { replay, firstDifferentBatch, sameRow, isoWeekStart, categoryShareOf } from '../src/lib/shared/ratingReplay.js'
import { skillProvider } from '../src/lib/shared/ratingSkill.js'
import { kMultiplier, lsi, anchorPull, RATING_DEFAULTS } from '../src/lib/shared/rating.js'
import { runElo } from '../scripts/lib/rating-dryrun-core.mjs'

// PR 4b-1：把實力分、LSI、K 倍率、錨點拉回接進重放引擎。全部用假的玩家與聯盟 id。

const H2H = 'Head-to-Head'
const ONE_WIN = 'Head-to-Head One Win'
const POINTS = 'Head-to-Head Fantasy Points'

let seq = 0
const mk = (over = {}) => ({
  id: `m${String(++seq).padStart(5, '0')}`,
  leagueId: 'L1',
  weekNumber: 1,
  weekType: 'regular_season',
  endDate: '2027-04-07',
  a: 'ZZ-A',
  b: 'ZZ-B',
  winner: 'ZZ-A',
  isTie: false,
  scoreA: 6,
  scoreB: 4,
  tieCats: 0,
  scoringType: H2H,
  ...over,
})
const won = (a, b, over = {}) => mk({ a, b, winner: a, ...over })
const tieOf = (over) => mk({ winner: null, isTie: true, scoreA: 5, scoreB: 5, ...over })

const near = (x, y, eps = 1e-9, msg = '') => assert.ok(Math.abs(x - y) <= eps, `${msg} ${x} 與 ${y} 差太多`)
const sumRatings = (ratings) => Object.values(ratings).reduce((s, r) => s + r.rating, 0)

// 固定的實力分提供者（不隨結算日變動）
const fixed = (skills, members = {}) => ({
  at: () => new Map(Object.entries(skills)),
  leagueMembers: new Map(Object.entries(members)),
})

const mulberry32 = (seed) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// 隨機情境：24 位玩家、3 個聯盟（週結束日分別落在週三、週日、週一）、新人逐步加入、後段是季後賽、三種計分方式
function scenario(seed = 7, { days = 12 } = {}) {
  const rand = mulberry32(seed)
  const players = Array.from({ length: 24 }, (_, i) => `ZZ-P${String(i).padStart(2, '0')}`)
  const leagueOf = ['L1', 'L2', 'L3']
  const endOffset = { L1: 2, L2: 6, L3: 7 } // 2027-04-05（週一）起算的第幾天：週三、週日、下週一
  const types = [H2H, ONE_WIN, POINTS]
  const matchups = []
  for (let w = 0; w < days; w++) {
    const pool = players.slice(0, Math.min(24, 8 + w * 2))
    for (let i = 0; i + 1 < pool.length; i += 2) {
      const league = leagueOf[(i / 2) % 3]
      const date = new Date(Date.UTC(2027, 3, 5 + w * 7 + endOffset[league])).toISOString().slice(0, 10)
      const roll = rand()
      matchups.push(
        mk({
          leagueId: league, endDate: date, a: pool[i], b: pool[i + 1], weekNumber: w + 1,
          winner: roll < 0.45 ? pool[i] : roll < 0.9 ? pool[i + 1] : null, isTie: roll >= 0.9,
          scoreA: Math.floor(rand() * 11), scoreB: Math.floor(rand() * 11), tieCats: Math.floor(rand() * 3),
          weekType: w >= days - 2 ? 'playoffs' : 'regular_season', scoringType: types[(i / 2) % 3],
        }),
      )
    }
  }
  // 跨聯盟：每週再加幾場「另一個聯盟」的對戰（週四結束），讓同一位玩家同一週出現在兩個不同結算日
  for (let w = 0; w < days; w++) {
    const pool = players.slice(0, Math.min(24, 8 + w * 2))
    for (let k = 0; k < 4; k++) {
      const a = pool[k]
      const b = pool[(k + 7) % pool.length]
      const date = new Date(Date.UTC(2027, 3, 5 + w * 7 + 3)).toISOString().slice(0, 10)
      const roll = rand()
      matchups.push(mk({ leagueId: 'L3', endDate: date, a, b, weekNumber: w + 1, winner: roll < 0.5 ? a : b, scoreA: 6, scoreB: 4, scoringType: H2H, weekType: w >= days - 2 ? 'playoffs' : 'regular_season' }))
    }
  }
  // 每位玩家的聯盟成員身分：隨機分配（部分玩家同時在兩個聯盟）
  const members = { L1: [], L2: [], L3: [] }
  players.forEach((p, i) => {
    members[leagueOf[i % 3]].push(p)
    if (rand() < 0.3) members[leagueOf[(i + 1) % 3]].push(p)
  })
  // 70% 的玩家有實力分，且隨結算日變動
  const hasSkill = new Set(players.filter(() => rand() < 0.7))
  const skillAt = (date) => {
    const wk = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.UTC(2027, 3, 5)) / (7 * 86400000))
    return new Map(players.filter((p) => hasSkill.has(p)).map((p, i) => [p, 500 + 90 * Math.sin(i * 1.7 + wk * 0.9)]))
  }
  return { players, matchups, provider: { at: skillAt, leagueMembers: new Map(Object.entries(members)) } }
}

// 每位玩家每個日曆週最多一列有拉回量
function assertOncePerWeek(rows) {
  const seen = new Map()
  for (const r of rows) {
    if (r.anchorPull === 0) continue
    const key = `${r.managerId}|${isoWeekStart(r.batchDate)}`
    assert.equal(seen.has(key), false, `${key} 同一週被拉回兩次`)
    seen.set(key, true)
  }
  return seen.size
}

// ─────────────────────────────────────────────────────────────
test('isoWeekStart：週一起算的日曆週（含跨年）', () => {
  assert.equal(isoWeekStart('2027-04-05'), '2027-04-05') // 週一
  assert.equal(isoWeekStart('2027-04-07'), '2027-04-05') // 週三
  assert.equal(isoWeekStart('2027-04-11'), '2027-04-05') // 週日
  assert.equal(isoWeekStart('2027-04-12'), '2027-04-12') // 下週一
  assert.equal(isoWeekStart('2027-01-01'), '2026-12-28') // 週五，跨年
})

test('向後相容：不給 skill、或給了但沒有任何實力分與聯盟成員，結果與 PR 3 逐位元相同；也與 PR 1 乾跑的 runElo 一致', () => {
  const { matchups } = scenario(11)
  const plain = replay(matchups)
  const empty = replay(matchups, { skill: fixed({}, {}) })
  assert.deepEqual(empty.rows, plain.rows)
  assert.deepEqual(empty.ratings, plain.ratings)
  assert.ok(plain.rows.every((r) => r.lsiMultiplier === 1 && r.anchorPull === 0), '沒有 skill：倍率 1、沒有拉回')

  const elo = runElo(
    matchups.map((m) => ({
      id: m.id, batch: m.endDate, a: m.a, b: m.b, result: m.isTie ? 'tie' : m.winner === m.a ? 'a' : 'b',
      shareA: m.scoringType === H2H ? categoryShareOf(m) : null, playoff: m.weekType === 'playoffs',
    })),
  )
  assert.equal(Object.keys(plain.ratings).length, elo.ratings.size)
  for (const [id, r] of elo.ratings) near(plain.ratings[id].rating, r, 1e-9, id)
})

test('LSI 倍率：強聯盟 K × 1.125、弱聯盟 × 0.9167、沒有成員資料或成員沒有實力分是 1；同一場雙方同一個倍率，Δ 恰好相反', () => {
  const skills = { A: 600, B: 600, C: 600, D: 600, E: 400, F: 400 }
  const members = { L1: ['A', 'B', 'C', 'D'], L2: ['E', 'F'], L4: ['Z1', 'Z2', 'Z3'] }
  const opts = { anchorLambda: 0, skill: fixed(skills, members) } // 先把錨點拉回關掉，只看 K 倍率
  const day = '2027-04-07'
  const { rows, ratings } = replay(
    [
      mk({ leagueId: 'L1', a: 'A', b: 'B', endDate: day, scoreA: 10, scoreB: 0, winner: 'A' }),
      mk({ leagueId: 'L2', a: 'E', b: 'F', endDate: day, scoreA: 10, scoreB: 0, winner: 'E' }),
      mk({ leagueId: 'L3', a: 'G', b: 'H', endDate: day, scoreA: 10, scoreB: 0, winner: 'G' }), // 沒有成員資料
      mk({ leagueId: 'L4', a: 'Z1', b: 'Z2', endDate: day, scoreA: 10, scoreB: 0, winner: 'Z1' }), // 成員都沒有實力分
    ],
    opts,
  )
  const strong = lsi({ memberSkillScores: [600, 600, 600, 600] })
  const weak = lsi({ memberSkillScores: [400, 400] })
  near(strong, 550)
  near(kMultiplier(strong), 1.125)
  near(kMultiplier(weak), 1 + (500 + (2 / 6) * -100 - 500) / 400)
  const byLeague = (league) => rows.filter((r) => r.leagueId === league)
  const ratingOf = (id) => ratings[id].rating
  // 第一場雙方都在定位期 K = 36；完勝 S = 1、預期 0.5 → A 方 Δ = K × 0.5
  for (const [league, mult] of [['L1', kMultiplier(strong)], ['L2', kMultiplier(weak)], ['L3', 1], ['L4', 1]]) {
    const [ra, rb] = byLeague(league)
    near(ra.lsiMultiplier, mult, 1e-12, league)
    assert.equal(ra.lsiMultiplier, rb.lsiMultiplier, '雙方同一個倍率')
    near(ra.k, 36 * mult, 1e-9, league)
    assert.equal(ra.k, rb.k)
    assert.equal(ra.delta + rb.delta, 0, '雙方 Δ 恰好相反')
    near(ra.delta, 36 * mult * 0.5, 1e-9)
  }
  near(ratingOf('A'), 500 + 18 * 1.125)
  near(sumRatings(ratings), 500 * Object.keys(ratings).length, 1e-9)
})

test('LSI：成員沒有實力分的人當 500；實力分提供者每個結算日各呼叫一次', () => {
  const calls = []
  const skill = {
    at: (d) => {
      calls.push(d)
      return { A: 700 }
    },
    leagueMembers: { L1: ['A', 'B', 'C'] },
  }
  const { rows } = replay(
    [won('A', 'B', { endDate: '2027-04-07' }), won('C', 'D', { endDate: '2027-04-07' }), won('A', 'B', { endDate: '2027-04-14' })],
    { skill, anchorLambda: 0 },
  )
  assert.deepEqual(calls, ['2027-04-07', '2027-04-14'])
  near(rows[0].lsiMultiplier, kMultiplier(lsi({ memberSkillScores: [500, 500, 700] })), 1e-12)
})

test('錨點拉回：拉回量 = λ × (實力分 − 結算日開始前的戰績分)，再扣掉同一批被拉回玩家的平均，總和為 0；沒有實力分的人不被拉、不計入平均', () => {
  const skills = { A: 600, B: 540, C: 480, D: 420, F: 700 }
  const day = '2027-04-07'
  const { rows, ratings } = replay(
    [tieOf({ a: 'A', b: 'B', endDate: day }), tieOf({ a: 'C', b: 'D', endDate: day }), tieOf({ a: 'E', b: 'F', endDate: day })],
    { skill: fixed(skills, {}) },
  )
  const raw = { A: 10, B: 4, C: -2, D: -8, F: 20 }
  const mean = Object.values(raw).reduce((s, v) => s + v, 0) / 5
  for (const [id, v] of Object.entries(raw)) near(ratings[id].rating, 500 + v - mean, 1e-9, id)
  assert.equal(ratings.E.rating, 500, '沒有實力分：不被拉')
  near(sumRatings(ratings), 3000, 1e-9)
  // 拉回量記在該玩家當天的第一列
  const pulls = Object.fromEntries(rows.filter((r) => r.anchorPull !== 0).map((r) => [r.managerId, r.anchorPull]))
  assert.deepEqual(Object.keys(pulls).sort(), ['A', 'B', 'C', 'D', 'F'])
  near(pulls.A, 10 - mean, 1e-9)
  assert.equal(rows.find((r) => r.managerId === 'E').anchorPull, 0)
  // 與 rating.js 的 anchorPull 一致
  const expected = anchorPull({ ratings: { A: 500, B: 500, C: 500, D: 500, F: 500 }, skills })
  for (const id of Object.keys(expected)) near(pulls[id], expected[id], 1e-12)
})

test('錨點拉回：用結算日「開始前」的戰績分（不是結算後）；同一天兩場的玩家只在第一列記一次拉回量', () => {
  const day = '2027-04-07'
  const skills = { A: 500, B: 500, C: 500, D: 500 }
  // A 同一天在兩個聯盟各一場（A 勝 B，A 勝 C）；D 對 E 完敗。實力分都是 500，拉回量 = 0.1 × (500 − 500) = 0
  const out = replay(
    [won('A', 'B', { leagueId: 'L1', endDate: day, scoreA: 10, scoreB: 0 }), won('A', 'C', { leagueId: 'L2', endDate: day, scoreA: 10, scoreB: 0 }), mk({ leagueId: 'L2', a: 'E', b: 'D', endDate: day, scoreA: 0, scoreB: 10, winner: 'D' })],
    { skill: fixed(skills, {}) },
  )
  assert.ok(out.rows.every((r) => Math.abs(r.anchorPull) < 1e-12), '戰績分剛好等於實力分之前，拉回量都是 0')
  // 隔週：A 戰績分 536、實力分 500 → 往下拉；只在 A 當天的第一列
  const week2 = replay(
    [
      won('A', 'B', { leagueId: 'L1', endDate: day, scoreA: 10, scoreB: 0 }), won('A', 'C', { leagueId: 'L2', endDate: day, scoreA: 10, scoreB: 0 }),
      tieOf({ leagueId: 'L1', a: 'A', b: 'B', endDate: '2027-04-14' }), tieOf({ leagueId: 'L2', a: 'A', b: 'C', endDate: '2027-04-14' }),
    ],
    { skill: fixed({ A: 500, B: 500, C: 500 }, {}) },
  )
  const a2 = week2.rows.filter((r) => r.managerId === 'A' && r.batchDate === '2027-04-14')
  assert.equal(a2.length, 2)
  assert.ok(a2[0].anchorPull !== 0 && a2[1].anchorPull === 0, '只記在第一列')
  assert.equal(a2[0].ratingBefore, a2[1].ratingBefore)
})

test('錨點拉回：每位玩家每個日曆週只拉一次（兩個聯盟的週結束日不同），下一週又可以再拉', () => {
  const skills = { X: 650, Y: 520, P1: 480, P2: 430, Q1: 560, Q2: 470, Z: 400, R1: 510, R2: 490 }
  const wed = '2027-04-07'
  const sun = '2027-04-11'
  const nextWed = '2027-04-14'
  const out = replay(
    [
      // 週三批次：X、Y、P1、P2；週日批次：X、Z、Q1、Q2、R1、R2（同一個日曆週）
      tieOf({ leagueId: 'L2', a: 'X', b: 'Y', endDate: wed }), tieOf({ leagueId: 'L2', a: 'P1', b: 'P2', endDate: wed }),
      tieOf({ leagueId: 'L1', a: 'X', b: 'Z', endDate: sun }), tieOf({ leagueId: 'L1', a: 'Q1', b: 'Q2', endDate: sun }), tieOf({ leagueId: 'L1', a: 'R1', b: 'R2', endDate: sun }),
      tieOf({ leagueId: 'L2', a: 'X', b: 'Y', endDate: nextWed }), tieOf({ leagueId: 'L2', a: 'P1', b: 'P2', endDate: nextWed }),
    ],
    { skill: fixed(skills, {}) },
  )
  const xRows = out.rows.filter((r) => r.managerId === 'X')
  assert.equal(xRows.length, 3)
  assert.ok(xRows[0].anchorPull !== 0, '週三（該週第一個批次）拉回')
  assert.equal(xRows[1].anchorPull, 0, '同一週的週日不再拉')
  assert.ok(xRows[2].anchorPull !== 0, '下一週可以再拉')
  assert.equal(assertOncePerWeek(out.rows) > 0, true)
  // 週日批次被拉回的只有那天第一次出現的玩家（X 已拉過）
  const sunPulled = out.rows.filter((r) => r.batchDate === sun && r.anchorPull !== 0).map((r) => r.managerId).sort()
  assert.deepEqual(sunPulled, ['Q1', 'Q2', 'R1', 'R2', 'Z'])
})

test('守恆與不變量：多週、多聯盟、跨聯盟玩家、定位期、季後賽、新人加入、有／沒有實力分混合：總和 = 500 × 人數；順序無關；重放兩次相同；每人每週只拉一次', () => {
  for (const seed of [3, 7, 21]) {
    const { players, matchups, provider } = scenario(seed)
    const out = replay(matchups, { skill: provider })
    assert.equal(Object.keys(out.ratings).length, 24)
    near(sumRatings(out.ratings), 500 * 24, 1e-6, `seed ${seed}`)
    assert.ok(assertOncePerWeek(out.rows) > 10, '情境要真的有被拉回的玩家')
    // 每位玩家：最終分數 − 500 = 各場 Δ 加總 + 各列拉回量加總
    for (const id of players) {
      const mine = out.rows.filter((r) => r.managerId === id)
      if (mine.length === 0) continue
      const total = mine.reduce((s, r) => s + r.delta, 0) + mine.reduce((s, r) => s + r.anchorPull, 0)
      near(out.ratings[id].rating, 500 + total, 1e-9, `${id} 分數 = 500 + Δ + 拉回`)
    }
    // 順序無關、重放兩次相同
    const rnd = mulberry32(seed + 100)
    const shuffled = [...matchups]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    const again = replay(shuffled, { skill: provider })
    assert.deepEqual(again.rows, out.rows)
    assert.deepEqual(again.ratings, out.ratings)
    assert.deepEqual(replay(matchups, { skill: provider }), out)
    // 倍率與 K：每一場雙方同一個倍率與 K
    for (let i = 0; i < out.rows.length; i += 2) {
      assert.equal(out.rows[i].lsiMultiplier, out.rows[i + 1].lsiMultiplier)
      assert.equal(out.rows[i].k, out.rows[i + 1].k)
      assert.equal(out.rows[i].delta + out.rows[i + 1].delta, 0)
    }
    assert.ok(out.rows.some((r) => r.lsiMultiplier !== 1), '情境要真的有聯盟強度倍率')
  }
})

test('K 倍率有被用到：同一批對戰，強聯盟成員的分數變動比 K 倍率 1 時大', () => {
  const day = '2027-04-07'
  const ms = [won('A', 'B', { endDate: day, scoreA: 10, scoreB: 0 })]
  const base = replay(ms, { anchorLambda: 0, skill: fixed({}, { L1: ['A', 'B'] }) })
  const strong = replay(ms, { anchorLambda: 0, skill: fixed({ A: 650, B: 650 }, { L1: ['A', 'B'] }) })
  assert.ok(strong.ratings.A.rating - 500 > base.ratings.A.rating - 500)
  near(strong.ratings.A.rating - 500, (base.ratings.A.rating - 500) * strong.rows[0].lsiMultiplier, 1e-9)
})

test('比對與重寫：實力分變動後，拉回量與倍率變了，firstDifferentBatch 從那個結算日起；沒變就是 null', () => {
  const { matchups, provider } = scenario(5)
  const stored = replay(matchups, { skill: provider }).rows
  assert.equal(firstDifferentBatch(stored, replay(matchups, { skill: provider }).rows), null)
  // 從 2027-04-21 起，所有人實力分 +30（有實力分的人）：那天以前不受影響
  const bumped = { ...provider, at: (d) => new Map([...provider.at(d)].map(([id, v]) => [id, d >= '2027-04-21' ? v + 30 + (id.charCodeAt(id.length - 1) % 3) * 20 : v])) }
  const changed = replay(matchups, { skill: bumped }).rows
  const first = firstDifferentBatch(stored, changed)
  assert.ok(first !== null && first >= '2027-04-21' && first <= '2027-04-28', `第一個不一樣的結算日 ${first}`)
  // 有 skill 與沒有 skill 的結果不同（倍率與拉回都不同），所以從頭就不同
  assert.equal(firstDifferentBatch(replay(matchups).rows, stored), matchups.map((m) => m.endDate).sort()[0])
})

test('sameRow：倍率或拉回量不同就不同；舊資料沒有這兩欄視為倍率 1、拉回 0', () => {
  const [row] = replay([mk()]).rows
  const legacy = { ...row }
  delete legacy.lsiMultiplier
  delete legacy.anchorPull
  assert.equal(sameRow(legacy, row), true)
  assert.equal(sameRow(row, { ...row, lsiMultiplier: 1.1 }), false)
  assert.equal(sameRow(row, { ...row, anchorPull: 0.5 }), false)
  assert.equal(sameRow(row, { ...row, lsiMultiplier: 1 + 1e-12, anchorPull: 1e-12 }), true)
})

test('和 skillProvider 串起來：以結算日為準採用已打完的週；成員資料原樣使用', () => {
  const week = (ws, we, P) => ({ week_start: ws, week_end: we, P, teams: 1 })
  const players = ['A', 'B', 'C', 'D']
  const managerWeeks = new Map(players.map((id, i) => [id, [week('2027-03-29', '2027-04-04', 0.5 + i * 0.1), week('2027-04-05', '2027-04-11', 0.5 - i * 0.1)]]))
  const provider = skillProvider({ managerWeeks, leagueMembers: new Map([['L1', players]]) })
  const out = replay([tieOf({ a: 'A', b: 'B', endDate: '2027-04-07' }), tieOf({ a: 'C', b: 'D', endDate: '2027-04-07' })], { skill: provider })
  // 2027-04-07 時第二週還沒打完（week_end 04-11），只用第一週
  const expectedSkills = players.map((id, i) => 500 + (0.5 + (1 / 5) * (0.5 + i * 0.1 - 0.5) - 0.5) * 400)
  const expectedLsi = lsi({ memberSkillScores: [...expectedSkills].sort((x, y) => x - y) })
  near(out.rows[0].lsiMultiplier, kMultiplier(expectedLsi), 1e-12)
  const pulled = anchorPull({ ratings: Object.fromEntries(players.map((id) => [id, 500])), skills: Object.fromEntries(players.map((id, i) => [id, expectedSkills[i]])) })
  for (const id of players) near(out.ratings[id].rating, 500 + pulled[id], 1e-9, id)
  near(sumRatings(out.ratings), 2000, 1e-9)
  assert.equal(RATING_DEFAULTS.anchorLambda, 0.1)
})

test('#499-2：一批只有一位可拉回的玩家時不標記「本週已拉」，同週之後人比較多的批次仍會拉他', () => {
  // 週三（04-07）那批只有 P1 有實力分；週日（04-11）那批 P1～P4 都有實力分
  const ms = [
    won('ZZ-P1', 'ZZ-X', { endDate: '2027-04-07', leagueId: 'L1' }),
    won('ZZ-P1', 'ZZ-P2', { endDate: '2027-04-11', leagueId: 'L2' }),
    won('ZZ-P3', 'ZZ-P4', { endDate: '2027-04-11', leagueId: 'L2' }),
  ]
  const out = replay(ms, { skill: fixed({ 'ZZ-P1': 600, 'ZZ-P2': 540, 'ZZ-P3': 480, 'ZZ-P4': 520 }, { L1: ['ZZ-P1', 'ZZ-X'], L2: ['ZZ-P1', 'ZZ-P2', 'ZZ-P3', 'ZZ-P4'] }) })
  const pullOf = (id, date) => out.rows.filter((r) => r.managerId === id && r.batchDate === date).reduce((s, r) => s + r.anchorPull, 0)
  assert.equal(pullOf('ZZ-P1', '2027-04-07'), 0, '單人批次拉回量是 0')
  assert.notEqual(pullOf('ZZ-P1', '2027-04-11'), 0, '沒有被單人批次佔掉當週的拉回機會')
  const sunday = ['ZZ-P1', 'ZZ-P2', 'ZZ-P3', 'ZZ-P4'].map((id) => pullOf(id, '2027-04-11'))
  near(sunday.reduce((s, x) => s + x, 0), 0, 1e-9, '同批總和為 0')
  near(sumRatings(out.ratings), 500 * 5, 1e-9, '守恆')
})

test('已知取捨：只有兩位可拉回的玩家時，扣平均後拉回只剩 ±1.00（批次越小拉回越弱，總和仍為 0）', () => {
  const out = replay([won('ZZ-A', 'ZZ-B', { endDate: '2027-04-11', scoreA: 5, scoreB: 5, winner: null, isTie: true, tieCats: 0 })], {
    skill: fixed({ 'ZZ-A': 600, 'ZZ-B': 580 }, { L1: ['ZZ-A', 'ZZ-B'] }),
  })
  const pulls = Object.fromEntries(out.rows.map((r) => [r.managerId, r.anchorPull]))
  near(pulls['ZZ-A'], 1, 1e-9)
  near(pulls['ZZ-B'], -1, 1e-9)
})
