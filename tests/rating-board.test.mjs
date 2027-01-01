import test from 'node:test'
import assert from 'node:assert/strict'
import { rankWithTies, buildLeagueBoard, lastBatchDeltas, finiteRating } from '../src/lib/shared/ratingBoard.js'
import { tierOf } from '../src/lib/shared/rating.js'
import { readFileSync } from 'node:fs'

// 聯盟內積分排行的純函式（#484 PR 6）。

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'
const D = '00000000-0000-4000-8000-00000000000d'

test('rankWithTies：同分並列、下一名跳號（1、2、2、4）；顯示精度（小數 2 位）以下的差異算同分', () => {
  assert.deepEqual(rankWithTies([600, 550, 550, 500]), [1, 2, 2, 4])
  assert.deepEqual(rankWithTies([500, 500, 500]), [1, 1, 1])
  assert.deepEqual(rankWithTies([510.001, 510.004, 509]), [1, 1, 3])
  assert.deepEqual(rankWithTies([510.01, 510]), [1, 2])
  assert.deepEqual(rankWithTies([]), [])
})

test('lastBatchDeltas：只加總「結算日＝該玩家最近結算日」的列，變動＝delta＋錨點拉回量；沒有列的玩家不在結果裡', () => {
  const rows = [
    { manager_id: A, batch_date: '2027-04-04', delta: 8, anchor_pull: -1 },
    { manager_id: A, batch_date: '2027-04-11', delta: 5, anchor_pull: 0.5 },
    { manager_id: A, batch_date: '2027-04-11', delta: -2, anchor_pull: 0 },
    { manager_id: B, batch_date: '2027-04-04', delta: -6.25, anchor_pull: null },
    { manager_id: C, batch_date: '2027-03-28', delta: 3, anchor_pull: 0 }, // C 的最近結算日是 4/04，這列不算
  ]
  const lastDates = new Map([[A, '2027-04-11'], [B, '2027-04-04'], [C, '2027-04-04'], [D, '2027-04-11']])
  const out = lastBatchDeltas(rows, lastDates)
  assert.equal(out.get(A), 3.5) // (5 + 0.5) + (−2 + 0)
  assert.equal(out.get(B), -6.25)
  assert.equal(out.has(C), false)
  assert.equal(out.has(D), false)
  assert.equal(lastBatchDeltas(rows, { [A]: '2027-04-04' }).get(A), 7) // 也接受一般物件
  assert.equal(lastBatchDeltas(null, lastDates).size, 0)
})

test('buildLeagueBoard：沒有 manager_ratings 列的成員視為 500／0 場／白銀（沒有定位期），仍有名次', () => {
  const out = buildLeagueBoard({
    members: [{ manager_id: A, nickname: '玩家A' }, { manager_id: B, nickname: '玩家B' }],
    ratings: [],
    deltas: new Map(),
  })
  assert.equal(out.hasData, true)
  assert.deepEqual(out.players.map((p) => ({ id: p.manager_id, rating: p.rating, games: p.games, tier: p.tier, rank: p.rank, delta_last: p.delta_last })), [
    { id: A, rating: 500, games: 0, tier: 'silver', rank: 1, delta_last: null },
    { id: B, rating: 500, games: 0, tier: 'silver', rank: 1, delta_last: null },
  ])
})

test('buildLeagueBoard：依戰績分由高到低、同分並列；等級用 rating.js 的 tierOf（不分場數，9 場也有等級）', () => {
  const members = [A, B, C, D].map((id, i) => ({ manager_id: id, nickname: `玩家${i + 1}` }))
  const ratings = [
    { manager_id: A, rating: 612.345, games: 12, last_batch_date: '2027-04-11' }, // 黃金
    { manager_id: B, rating: 455.5, games: 12, last_batch_date: '2027-04-11' }, // 白銀
    { manager_id: C, rating: 612.345, games: 9, last_batch_date: '2027-04-11' }, // 同分、只有 9 場：一樣有等級
    { manager_id: D, rating: 400, games: 20, last_batch_date: '2027-04-11' }, // 青銅
  ]
  const out = buildLeagueBoard({ members, ratings, deltas: new Map([[A, 7.123], [D, -9]]) })
  assert.equal(out.hasData, true)
  assert.deepEqual(out.players.map((p) => [p.manager_id, p.rank, p.tier, p.rating, p.delta_last]), [
    [A, 1, 'gold', 612.35, 7.12], // 同分時場數多的排前面
    [C, 1, 'gold', 612.35, null],
    [B, 3, 'silver', 455.5, null],
    [D, 4, 'bronze', 400, -9],
  ])
})

test('buildLeagueBoard：同分同場數依暱稱、再依 manager_id 排，順序穩定；輸入順序不影響結果', () => {
  const members = [{ manager_id: C, nickname: '丙' }, { manager_id: A, nickname: '甲' }, { manager_id: B, nickname: '乙' }]
  const ratings = members.map((m) => ({ manager_id: m.manager_id, rating: 520, games: 11, last_batch_date: '2027-04-11' }))
  const forward = buildLeagueBoard({ members, ratings, deltas: new Map() }).players.map((p) => p.manager_id)
  const reversed = buildLeagueBoard({ members: [...members].reverse(), ratings: [...ratings].reverse(), deltas: new Map() }).players.map((p) => p.manager_id)
  assert.deepEqual(forward, reversed)
  assert.equal(new Set(buildLeagueBoard({ members, ratings, deltas: new Map() }).players.map((p) => p.rank)).size, 1) // 全部並列第 1
})

test('buildLeagueBoard：hasData 只看有沒有成員（0 場也顯示積分表，沒有定位期）；不回傳 email 與帳號名稱', () => {
  const members = [{ manager_id: A, nickname: '甲', email_address: 'zz@example.test', managers: { name: 'ZZ帳號' } }]
  const none = buildLeagueBoard({ members, ratings: [{ manager_id: A, rating: 500, games: 0 }], deltas: new Map() })
  assert.equal(none.hasData, true)
  assert.equal(buildLeagueBoard({ members: [], ratings: [], deltas: new Map() }).hasData, false)
  const some = buildLeagueBoard({ members, ratings: [{ manager_id: A, rating: 508, games: 1 }], deltas: new Map() })
  assert.equal(some.hasData, true)
  assert.deepEqual(Object.keys(some.players[0]).sort(), ['delta_last', 'games', 'manager_id', 'nickname', 'rank', 'rating', 'tier'])
})

// 審查必修 2：等級要用原始積分判定。先四捨五入到小數 2 位再判定，549.998 會變成 550.00 而提早升成黃金。
test('等級用原始積分判定：門檻前後的點不會被四捨五入提早升級（549.998／649.998／749.998 與 449.999）', () => {
  const cases = [
    [449.999, 'bronze'], [450, 'silver'],
    [549.998, 'silver'], [549.999, 'silver'], [550, 'gold'],
    [649.998, 'gold'], [650, 'platinum'],
    [749.998, 'platinum'], [750, 'diamond'],
  ]
  for (const [rating, expected] of cases) {
    assert.equal(tierOf(rating, 12).key, expected, `tierOf(${rating}) 本身的判定`)
    const out = buildLeagueBoard({ members: [{ manager_id: A, nickname: 'ZZ甲' }], ratings: [{ manager_id: A, rating, games: 12 }] })
    assert.equal(out.players[0].tier, expected, `排行榜裡 ${rating} 應是 ${expected}，不能因為四捨五入提早升級`)
  }
  // 輸出的 rating 仍是小數 2 位（顯示精度），所以顯示 550 的人可以是白銀（549.998）；等級以原始積分為準
  const edge = buildLeagueBoard({ members: [{ manager_id: A, nickname: 'ZZ甲' }], ratings: [{ manager_id: A, rating: 549.998, games: 12 }] })
  assert.equal(edge.players[0].rating, 550)
  assert.equal(edge.players[0].tier, 'silver')
})

// 審查建議 6：無法轉成有限數字的積分不丟例外，也不把成員藏起來；當成預設 500 分。
test('異常積分資料：NaN、Infinity、物件、陣列、布林、空字串、null 都不丟例外，成員仍在榜上，視為 500 分', () => {
  const bad = [NaN, Infinity, -Infinity, {}, [5], [], true, false, '', '   ', 'abc', null, undefined]
  for (const rating of bad) {
    const out = buildLeagueBoard({ members: [{ manager_id: A, nickname: 'ZZ甲' }], ratings: [{ manager_id: A, rating, games: 12 }] })
    assert.equal(out.players.length, 1, `rating=${String(rating)} 成員不能消失`)
    assert.equal(out.players[0].rating, 500, `rating=${String(rating)} 應視為 500`)
    assert.equal(out.players[0].tier, 'silver')
  }
  assert.equal(finiteRating('503.5'), 503.5)
  assert.equal(finiteRating(0), 0)
  assert.equal(finiteRating(-1), -1)
  assert.equal(finiteRating(''), null)
  assert.equal(finiteRating(null), null)
  assert.equal(finiteRating({}), null)
})

// 審查建議 4：名次用小數 2 位判斷同分，畫面也要顯示 2 位小數，否則 534.51 與 534.52 都顯示 534.5 卻名次不同。
test('並列精度與顯示一致：534.51 與 534.52 名次不同，畫面顯示兩位小數（534.51 與 534.52）', () => {
  const out = buildLeagueBoard({
    members: [{ manager_id: A, nickname: 'ZZ甲' }, { manager_id: B, nickname: 'ZZ乙' }],
    ratings: [{ manager_id: A, rating: 534.51, games: 12 }, { manager_id: B, rating: 534.52, games: 12 }],
  })
  assert.deepEqual(out.players.map((p) => [p.manager_id, p.rank]), [[B, 1], [A, 2]])
  assert.deepEqual(out.players.map((p) => p.rating.toFixed(2)), ['534.52', '534.51'])
  const panel = readFileSync(new URL('../src/components/overview/RatingPanel.js', import.meta.url), 'utf8')
  assert.match(panel, /player\.rating\.toFixed\(2\)/)
  assert.doesNotMatch(panel, /player\.rating\.toFixed\(1\)/)
})

test('buildLeagueBoard：資料不乾淨時不丟例外（場數是字串、暱稱缺少）', () => {
  const out = buildLeagueBoard({
    members: [{ manager_id: A, nickname: null }],
    ratings: [{ manager_id: A, rating: '503.5', games: '11', last_batch_date: null }],
    deltas: undefined,
  })
  assert.equal(out.players[0].nickname, '')
  assert.equal(out.players[0].rating, 503.5)
  assert.equal(out.players[0].games, 11)
  assert.equal(out.players[0].tier, 'silver')
})
