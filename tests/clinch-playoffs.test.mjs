import test from 'node:test'
import assert from 'node:assert/strict'
import { computeClinched, matchupUnit, playoffSpots } from '../src/lib/shared/clinchPlayoffs.js'

const T = (id, w, l, t = 0) => ({ manager_id: id, wins: w, losses: l, ties: t })
const open = (a, b) => ({ manager_id_a: a, manager_id_b: b, winner_manager_id: null, is_tie: false })

test('playoffSpots：解析「N teams - M weeks」', () => {
  assert.equal(playoffSpots('4 teams - 2 weeks'), 4)
  assert.equal(playoffSpots('2 teams - 1 week'), 2)
  assert.equal(playoffSpots('8 teams - 3 weeks'), 8)
  assert.equal(playoffSpots('No playoffs'), 0)
  assert.equal(playoffSpots(null), 0)
})
test('matchupUnit：類別制＝類別總數，其他計分＝1', () => {
  assert.equal(matchupUnit({ scoringType: 'Head-to-Head', batterCategories: ['a', 'b'], pitcherCategories: ['c'] }), 3)
  assert.equal(matchupUnit({ scoringType: 'Head-to-Head', batterCategories: [], pitcherCategories: null, fallbackCategories: 12 }), 12)
  assert.equal(matchupUnit({ scoringType: 'Head-to-Head One Win' }), 1)
  assert.equal(matchupUnit({ scoringType: 'Head-to-Head Fantasy Points', batterCategories: ['a'] }), 1)
})
test('賽季尾聲：領先到後面的隊追不上 → 確定晉級；其他不確定', () => {
  // 6 隊取 2。A、B 各 9 勝 0 敗；C~F 都只有 1 勝，剩下 1 場、一場最多 +1 → 最高 2/10… 追不上 A、B
  const standings = [T('A', 9, 0), T('B', 9, 0), T('C', 1, 8), T('D', 1, 8), T('E', 1, 8), T('F', 1, 8)]
  const matchups = [open('A', 'C'), open('B', 'D'), open('E', 'F')]
  const c = computeClinched({ standings, matchups, spots: 2, unit: 1 })
  assert.deepEqual([...c].sort(), ['A', 'B'])
})
test('賽季剛開始：沒有任何人確定', () => {
  const standings = ['A', 'B', 'C', 'D'].map((id) => T(id, 0, 0))
  const matchups = [open('A', 'B'), open('C', 'D'), open('A', 'C'), open('B', 'D')]
  assert.equal(computeClinched({ standings, matchups, spots: 2, unit: 1 }).size, 0)
})
test('例行賽全部打完：前 N 名（沒有同分爭議）全部確定', () => {
  const standings = [T('A', 5, 1), T('B', 4, 2), T('C', 3, 3), T('D', 2, 4), T('E', 1, 5)]
  assert.deepEqual([...computeClinched({ standings, matchups: [], spots: 3, unit: 1 })].sort(), ['A', 'B', 'C'])
})
test('邊界同分：結算完但第 N 名與第 N+1 名同勝率 → 保守不標示', () => {
  const standings = [T('A', 5, 1), T('B', 4, 2), T('C', 3, 3), T('D', 3, 3)]
  assert.deepEqual([...computeClinched({ standings, matchups: [], spots: 3, unit: 1 })].sort(), ['A', 'B'])
})
test('晉級隊數 ≥ 隊數、沒有季後賽、單位無效 → 不標示', () => {
  const standings = [T('A', 1, 0), T('B', 0, 1)]
  assert.equal(computeClinched({ standings, matchups: [], spots: 2, unit: 1 }).size, 0)
  assert.equal(computeClinched({ standings, matchups: [], spots: 0, unit: 1 }).size, 0)
  assert.equal(computeClinched({ standings, matchups: [], spots: 1, unit: 0 }).size, 0)
})
test('輪空（沒有對手）與已結算的對戰不算剩餘；類別制單位放大剩餘場數', () => {
  const standings = [T('A', 30, 6), T('B', 6, 30), T('C', 12, 24)]
  const base = [{ manager_id_a: 'A', manager_id_b: null, winner_manager_id: null, is_tie: false }, { manager_id_a: 'B', manager_id_b: 'C', winner_manager_id: 'B', is_tie: false }]
  assert.deepEqual([...computeClinched({ standings, matchups: base, spots: 1, unit: 12 })], ['A'])
  // 剩 1 場未結算的 B vs C、單位 12：B 最好 (6+12)/48，仍追不上 A 的 30/36 最差 30/48？不，A 沒剩場、最差＝30/36
  const withOpen = [...base.slice(0, 1), open('B', 'C')]
  assert.deepEqual([...computeClinched({ standings, matchups: withOpen, spots: 1, unit: 12 })], ['A'])
})

// 正確性：窮舉所有剩餘對戰結果，凡是被標示 clinched 的隊，在「任何」結果下、同勝率算最不利的情況，名次都不會掉出前 N 名
test('窮舉驗證：被標示的隊在所有可能結果下都進前 N 名（隨機 300 個聯盟）', () => {
  let seed = 12345
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
  let flagged = 0
  for (let trial = 0; trial < 300; trial++) {
    const n = 4 + Math.floor(rnd() * 3) // 4~6 隊
    const ids = Array.from({ length: n }, (_, i) => 'T' + i)
    const spots = 1 + Math.floor(rnd() * (n - 1))
    const standings = ids.map((id) => T(id, Math.floor(rnd() * 8), Math.floor(rnd() * 8), Math.floor(rnd() * 3)))
    const nOpen = Math.floor(rnd() * 6) // 0~5 場剩餘
    const matchups = []
    for (let k = 0; k < nOpen; k++) {
      const a = Math.floor(rnd() * n); let b = Math.floor(rnd() * n); if (b === a) b = (a + 1) % n
      matchups.push(open(ids[a], ids[b]))
    }
    const clinched = computeClinched({ standings, matchups, spots, unit: 1 })
    if (clinched.size === 0) continue
    flagged += clinched.size
    const total = 3 ** matchups.length
    for (let code = 0; code < total; code++) {
      const rec = new Map(standings.map((t) => [t.manager_id, { w: t.wins, l: t.losses, t: t.ties }]))
      let c = code
      for (const m of matchups) {
        const r = c % 3; c = Math.floor(c / 3)
        const A = rec.get(m.manager_id_a), B = rec.get(m.manager_id_b)
        if (r === 0) { A.w++; B.l++ } else if (r === 1) { B.w++; A.l++ } else { A.t++; B.t++ }
      }
      const pct = (x) => { const g = x.w + x.l + x.t; return g ? (x.w + 0.5 * x.t) / g : 0 }
      for (const id of clinched) {
        const mine = pct(rec.get(id))
        const worstRank = 1 + ids.filter((o) => o !== id && pct(rec.get(o)) >= mine).length
        assert.ok(worstRank <= spots, `trial ${trial} ${id} 在結果 ${code} 最差名次 ${worstRank} > ${spots}`)
      }
    }
  }
  assert.ok(flagged > 50, `隨機資料太少被標示（${flagged}），測試沒意義`)
})
