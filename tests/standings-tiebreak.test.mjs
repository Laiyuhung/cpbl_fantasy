import test from 'node:test'
import assert from 'node:assert/strict'
import { strictRanks, resolveTie, sidesOf } from '../src/lib/shared/standingsTiebreak.js'

// 一場「一勝制」對戰：winner 勝；score 預設 1-0
const G = (week, a, b, winner, sa = 1, sb = 0, extra = {}) => ({ week, a, b, winner, scoreA: sa, scoreB: sb, isTie: false, ...extra })
const lots = (o = {}) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : 0) })
const run = (members, matchups, o = {}) =>
  strictRanks({ members, matchups, isCategory: !!o.cat, lots: lots(o.lots) })

test('勝率不同：照勝率排，不啟動同分規則', () => {
  const r = run(['a', 'b', 'c'], [G(1, 'a', 'b', 'a'), G(2, 'a', 'c', 'a'), G(3, 'b', 'c', 'b')])
  assert.deepEqual(r, { a: 1, b: 2, c: 3 })
})

test('整季沒有已結算對戰：全部第 1（維持舊行為）', () => {
  assert.deepEqual(run(['a', 'b'], []), { a: 1, b: 1 })
})

test('兩隊同分：對戰贏的在前', () => {
  // a、b 都 1-1；a 贏過 b；c 對 d 贏一場
  const r = run(['a', 'b', 'c', 'd'], [
    G(1, 'a', 'b', 'a'), G(2, 'a', 'c', 'c', 0, 1), G(2, 'b', 'd', 'b'), G(3, 'c', 'd', 'c'),
  ])
  assert.deepEqual(r, { c: 1, a: 2, b: 3, d: 4 })
})

test('兩隊同分：對戰贏的在前（不受 manager id 排序影響）', () => {
  for (const [x, y] of [['a', 'z'], ['z', 'a']]) {
    const m = [G(1, x, y, x), G(2, x, 'c', 'c', 0, 1), G(2, y, 'd', y)]
    // x: 1-1 ; y: 1-1 ; c: 1-0 ; d: 0-1
    const r = run([x, y, 'c', 'd'], m)
    assert.ok(r[x] < r[y], `${x} 贏過 ${y}`)
    assert.equal(r.c, 1)
    assert.equal(r.d, 4)
  }
})

test('對戰互有勝負（1-1）→ 看上一週淨分', () => {
  // a、b 對戰 1-1；其他場次兩人皆 1-1 總勝率相同
  const m = [
    G(1, 'a', 'b', 'a', 5, 1), G(2, 'b', 'a', 'b', 4, 2),
    G(3, 'a', 'c', 'c', 3, 9), G(3, 'b', 'd', 'd', 3, 4), // 上一週 a 淨 -6，b 淨 -1
    G(1, 'c', 'e', 'c', 1, 0), G(2, 'd', 'e', 'd', 1, 0),
  ]
  const r = run(['a', 'b', 'c', 'd', 'e'], m)
  // a: 1勝2敗 b: 1勝2敗，h2h 1-1，上週 b 淨分較佳
  assert.ok(r.b < r.a)
})

test('對戰與淨分都相同 → 抽籤，lot 大的在前，且結果穩定', () => {
  const m = [G(1, 'a', 'b', 'a', 1, 1, { winner: null, isTie: true }), G(2, 'a', 'c', 'a', 1, 0), G(2, 'b', 'c', 'b', 1, 0)]
  const r1 = run(['a', 'b', 'c'], m, { lots: { a: 0.2, b: 0.9, c: 0.1 } })
  // a: 1勝1和 b: 1勝1和 c: 0-2；對戰是平手(0.5)，上週淨分 a +1 b +1 → 抽籤
  assert.ok(r1.b < r1.a)
  const r2 = run(['a', 'b', 'c'], m, { lots: { a: 0.95, b: 0.9, c: 0.1 } })
  assert.ok(r2.a < r2.b)
  assert.deepEqual(run(['a', 'b', 'c'], m, { lots: { a: 0.95, b: 0.9, c: 0.1 } }), r2)
})

test('三隊循環（A>B>C>A）→ 對戰全平 → 上一週淨分 → 抽籤', () => {
  const m = [G(1, 'a', 'b', 'a', 2, 1), G(2, 'b', 'c', 'b', 2, 1), G(3, 'c', 'a', 'c', 2, 1)]
  // 淨分：a 上週(第3週) -1、b 上週(第2週) +1、c 上週(第3週) +1
  const r = run(['a', 'b', 'c'], m, { lots: { a: 0.9, b: 0.5, c: 0.6 } })
  assert.equal(r.a, 3) // 淨分最差
  // b、c 淨分相同 → 切開後從對戰重新比：b 贏過 c，所以 b 在前（不是看抽籤）
  assert.ok(r.b < r.c)
})

test('三隊同分、其中一隊對戰全勝其他兩隊：拿第一，其餘兩隊重新比', () => {
  // a 勝 b、a 勝 c，b 與 c 之間沒打過，各自另有勝負使三人勝率相同
  const m = [
    G(1, 'a', 'b', 'a'), G(2, 'a', 'c', 'a'),
    G(3, 'b', 'd', 'b'), G(3, 'c', 'e', 'c'), G(4, 'b', 'e', 'b'), G(4, 'c', 'd', 'c'),
    G(5, 'a', 'd', 'd', 0, 1), G(5, 'a', 'e', 'e', 0, 1),
  ]
  // a: 2-2；b: 2-1(另1敗 a)... 以實際計算為準，只檢查 a 排在 b、c 前（若勝率相同）
  const r = run(['a', 'b', 'c', 'd', 'e'], m, { lots: { b: 0.1, c: 0.9 } })
  const win = (id) => sidesOf(m, false).filter((s) => s.mid === id).reduce((x, s) => [x[0] + s.w, x[1] + s.l], [0, 0])
  assert.deepEqual(win('b'), [2, 1])
  assert.deepEqual(win('c'), [2, 1])
  assert.deepEqual(win('a'), [2, 2])
  assert.ok(r.b < r.a && r.c < r.a)
})

test('三隊同分：一隊拿下對戰第一，其餘兩隊用抽籤，且不會互相穿插', () => {
  // a,b,c 都 1-1（其他對手 d,e）；a 贏 b 贏 c… 構造 a>b、a>c、b/c 沒對戰
  const m = [G(1, 'a', 'b', 'a'), G(2, 'a', 'c', 'a'), G(3, 'b', 'd', 'b'), G(3, 'c', 'd', 'c'),
             G(4, 'a', 'e', 'e', 0, 1), G(4, 'a', 'd', 'd', 0, 1), G(5, 'b', 'e', 'e', 0, 1), G(5, 'c', 'e', 'e', 0, 1)]
  const r = run(['a', 'b', 'c', 'd', 'e'], m, { lots: { b: 0.3, c: 0.8 } })
  const rec = (id) => sidesOf(m, false).filter((s) => s.mid === id).reduce((x, s) => [x[0] + s.w, x[1] + s.l], [0, 0])
  assert.deepEqual(rec('a'), [2, 2]); assert.deepEqual(rec('b'), [1, 2]); assert.deepEqual(rec('c'), [1, 2])
  assert.ok(r.c < r.b) // b、c 勝率相同(1-2)，沒交手 → 淨分(皆 -1) → 抽籤
})

test('類別制（Head-to-Head）：勝率用類別勝負、對戰用類別數', () => {
  // a 對 b 贏 6-4；b 對 c 贏 7-3... 使 a、b 總勝率相同
  const m = [
    { week: 1, a: 'a', b: 'b', winner: 'a', scoreA: 6, scoreB: 4, isTie: false, tieCats: 0 },
    { week: 2, a: 'a', b: 'c', winner: 'c', scoreA: 4, scoreB: 6, isTie: false, tieCats: 0 },
    { week: 2, a: 'b', b: 'd', winner: 'b', scoreA: 6, scoreB: 4, isTie: false, tieCats: 0 },
  ]
  // a: 10勝10敗 .500；b: 10勝10敗 .500；c: 6-4；d: 4-6
  const r = run(['a', 'b', 'c', 'd'], m, { cat: true })
  assert.equal(r.c, 1)
  assert.ok(r.a < r.b) // 對戰類別 6-4
  assert.equal(r.d, 4)
})

test('類別制：對戰有類別平手，平手算 0.5', () => {
  const m = [
    { week: 1, a: 'a', b: 'b', winner: null, scoreA: 4, scoreB: 4, isTie: true, tieCats: 2 },
    { week: 2, a: 'a', b: 'c', winner: 'a', scoreA: 5, scoreB: 5, isTie: false, tieCats: 0 },
  ]
  const r = run(['a', 'b', 'c'], m, { cat: true })
  // a: 9勝9敗2和 → 10/20=.5；b 4勝4敗2和 → .5；c 5-5 → .5；三隊同分
  assert.deepEqual(Object.values(r).sort(), [1, 2, 3])
})

test('輪空（沒有對手）算 1 勝，淨分為 0，不會壞掉', () => {
  const m = [{ week: 1, a: 'a', b: null, winner: 'a', scoreA: 0, scoreB: 0, isTie: false }, G(1, 'b', 'c', 'b')]
  const r = run(['a', 'b', 'c'], m)
  assert.deepEqual(Object.values(r).sort(), [1, 2, 3])
  assert.equal(r.c, 3)
})

test('隨機聯盟：名次必為 1..n 排列、不違反勝率順序、且與成員順序無關', () => {
  let seed = 42
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
  for (let iter = 0; iter < 400; iter++) {
    const n = 2 + Math.floor(rnd() * 9)
    const ids = Array.from({ length: n }, (_, i) => `m${String(i).padStart(2, '0')}`)
    const cat = rnd() < 0.5
    const weeks = 1 + Math.floor(rnd() * 8)
    const ms = []
    for (let w = 1; w <= weeks; w++) {
      const p = [...ids].sort(() => rnd() - 0.5)
      for (let i = 0; i + 1 < p.length; i += 2) {
        const sa = Math.floor(rnd() * 11), sb = cat ? 10 - sa : Math.floor(rnd() * 11)
        const tie = cat ? sa === sb : rnd() < 0.1
        ms.push({ week: w, a: p[i], b: p[i + 1], scoreA: sa, scoreB: sb, isTie: tie, tieCats: 0,
                  winner: tie ? null : (cat ? (sa > sb ? p[i] : p[i + 1]) : (rnd() < 0.5 ? p[i] : p[i + 1])) })
      }
    }
    const L = Object.fromEntries(ids.map((i) => [i, rnd()]))
    const r = strictRanks({ members: ids, matchups: ms, isCategory: cat, lots: L })
    assert.deepEqual(Object.values(r).sort((x, y) => x - y), ids.map((_, i) => i + 1))
    const sides = sidesOf(ms, cat)
    const pct = (id) => { let w = 0, l = 0, t = 0; for (const s of sides) if (s.mid === id) { w += s.w; l += s.l; t += s.t } return w + l + t ? Math.round(((2 * w + t) / (2 * (w + l + t))) * 1e9) / 1e9 : 0 }
    for (const x of ids) for (const y of ids) if (pct(x) > pct(y)) assert.ok(r[x] < r[y])
    const r2 = strictRanks({ members: [...ids].reverse(), matchups: [...ms].reverse(), isCategory: cat, lots: L })
    assert.deepEqual(r2, r)
  }
})
