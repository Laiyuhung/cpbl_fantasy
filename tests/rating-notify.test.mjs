import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRatingNotifications } from '../src/lib/shared/ratingNotify.js'

// 結算通知的純函式（#484 PR 8）。只用 ZZ 假資料。
const row = (over) => ({ managerId: 'ZZ-A', batchDate: '2027-04-05', delta: 9, anchorPull: 0, result: 'win', ...over })

test('同一天多場：變動＝Σ(delta＋拉回)，戰績文字依勝負和；等級用目前的分數與場數', () => {
  const out = buildRatingNotifications({
    rows: [row({ delta: -5, anchorPull: 1, result: 'loss' }), row({ delta: 6 })],
    ratings: { 'ZZ-A': { rating: 560, games: 12 } },
    prevLast: new Map(),
  })
  assert.equal(out.length, 1)
  assert.equal(out[0].title, '積分結算 +2.0：目前 560.00 分')
  assert.equal(out[0].body, '2027-04-05 結算 2 場（1勝 1負），黃金。')
  assert.deepEqual([out[0].kind, out[0].league, out[0].link, out[0].dedupe], ['system', null, '/rating', 'rating:2027-04-05'])
})

test('只通知比結算前最後結算日更新的日子；每人只取最新的一天；變動是負數與零的寫法', () => {
  const rows = [row({ batchDate: '2027-04-05' }), row({ batchDate: '2027-04-12', delta: -3.04 }), row({ managerId: 'ZZ-B', batchDate: '2027-04-12', delta: 0, result: 'tie' })]
  const ratings = { 'ZZ-A': { rating: 500, games: 2 }, 'ZZ-B': { rating: 500, games: 1 } }
  const out = buildRatingNotifications({ rows, ratings, prevLast: new Map([['ZZ-A', '2027-04-05']]) })
  assert.deepEqual(out.map((n) => [n.manager, n.dedupe]), [['ZZ-A', 'rating:2027-04-12'], ['ZZ-B', 'rating:2027-04-12']])
  assert.match(out[0].title, /^積分結算 −3\.0：/)
  assert.match(out[1].title, /^積分結算 ±0：/)
  assert.deepEqual(buildRatingNotifications({ rows, ratings, prevLast: new Map([['ZZ-A', '2027-04-12'], ['ZZ-B', '2027-04-12']]) }), [])
})

test('沒有目前分數的玩家（資料異常）略過；空輸入回空陣列', () => {
  assert.deepEqual(buildRatingNotifications({ rows: [row()], ratings: {}, prevLast: new Map() }), [])
  assert.deepEqual(buildRatingNotifications({ rows: null, ratings: null }), [])
})
