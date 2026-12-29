import test from 'node:test'
import assert from 'node:assert/strict'
import { rankWithTies, buildLeagueBoard, lastBatchDeltas } from '../src/lib/shared/ratingBoard.js'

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

test('buildLeagueBoard：沒有 manager_ratings 列的成員視為 500／0 場／定位中，仍有名次', () => {
  const out = buildLeagueBoard({
    members: [{ manager_id: A, nickname: '玩家A' }, { manager_id: B, nickname: '玩家B' }],
    ratings: [],
    deltas: new Map(),
  })
  assert.equal(out.hasData, false)
  assert.deepEqual(out.players.map((p) => ({ id: p.manager_id, rating: p.rating, games: p.games, tier: p.tier, rank: p.rank, delta_last: p.delta_last })), [
    { id: A, rating: 500, games: 0, tier: 'provisional', rank: 1, delta_last: null },
    { id: B, rating: 500, games: 0, tier: 'provisional', rank: 1, delta_last: null },
  ])
})

test('buildLeagueBoard：依戰績分由高到低、同分並列；等級用 rating.js 的 tierOf（未滿 10 場是定位中）', () => {
  const members = [A, B, C, D].map((id, i) => ({ manager_id: id, nickname: `玩家${i + 1}` }))
  const ratings = [
    { manager_id: A, rating: 612.345, games: 12, last_batch_date: '2027-04-11' }, // 黃金
    { manager_id: B, rating: 455.5, games: 12, last_batch_date: '2027-04-11' }, // 白銀
    { manager_id: C, rating: 612.345, games: 9, last_batch_date: '2027-04-11' }, // 同分、但還在定位期
    { manager_id: D, rating: 400, games: 20, last_batch_date: '2027-04-11' }, // 青銅
  ]
  const out = buildLeagueBoard({ members, ratings, deltas: new Map([[A, 7.123], [D, -9]]) })
  assert.equal(out.hasData, true)
  assert.deepEqual(out.players.map((p) => [p.manager_id, p.rank, p.tier, p.rating, p.delta_last]), [
    [A, 1, 'gold', 612.35, 7.12], // 同分時場數多的排前面
    [C, 1, 'provisional', 612.35, null],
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

test('buildLeagueBoard：hasData 只看有沒有人完成過已結算對戰（games > 0）；不回傳 email 與帳號名稱', () => {
  const members = [{ manager_id: A, nickname: '甲', email_address: 'zz@example.test', managers: { name: 'ZZ帳號' } }]
  const none = buildLeagueBoard({ members, ratings: [{ manager_id: A, rating: 500, games: 0 }], deltas: new Map() })
  assert.equal(none.hasData, false)
  const some = buildLeagueBoard({ members, ratings: [{ manager_id: A, rating: 508, games: 1 }], deltas: new Map() })
  assert.equal(some.hasData, true)
  assert.deepEqual(Object.keys(some.players[0]).sort(), ['delta_last', 'games', 'manager_id', 'nickname', 'rank', 'rating', 'tier'])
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
