import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RATING_EPOCH_DATE, matchupFingerprint, isSettleable, categoryShareOf, replay, firstDifferentBatch, diffRatings, sameRow,
} from '../src/lib/shared/ratingReplay.js'
import { settleMatchup } from '../src/lib/shared/rating.js'

// 全部用假的玩家與聯盟 id；沒有任何真實資料。

const H2H = 'Head-to-Head'
const ONE_WIN = 'Head-to-Head One Win'
const POINTS = 'Head-to-Head Fantasy Points'

let seq = 0
const mk = (over = {}) => ({
  id: `m${String(++seq).padStart(4, '0')}`,
  leagueId: 'L1',
  weekNumber: 1,
  weekType: 'regular_season',
  endDate: '2027-04-05',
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

const sumRatings = (ratings) => Object.values(ratings).reduce((s, r) => s + r.rating, 0)
const near = (x, y, eps = 1e-9) => assert.ok(Math.abs(x - y) <= eps, `${x} 與 ${y} 差太多`)

test('第一場：雙方都在定位期（K=36）。類別全勝 +18／−18，6:4 險勝 +13.68，5:5 和局 0', () => {
  const sweep = replay([mk({ scoreA: 10, scoreB: 0 })])
  near(sweep.ratings['ZZ-A'].rating, 518)
  near(sweep.ratings['ZZ-B'].rating, 482)
  const close = replay([mk()])
  near(close.ratings['ZZ-A'].rating, 500 + 36 * (0.7 + 0.3 * 0.6 - 0.5))
  const tie = replay([mk({ winner: null, isTie: true, scoreA: 5, scoreB: 5 })])
  near(tie.ratings['ZZ-A'].rating, 500)
  near(tie.ratings['ZZ-B'].rating, 500)
})

test('每場產生雙方各一列，數字和 rating.js 的 settleMatchup 完全一致，雙方 delta 恰好相反', () => {
  const m = mk({ scoreA: 7, scoreB: 3 })
  const { rows } = replay([m])
  assert.equal(rows.length, 2)
  const direct = settleMatchup({ ratingA: 500, ratingB: 500, gamesA: 0, gamesB: 0, scoringType: H2H, result: 'win', catShare: 0.7 })
  const [ra, rb] = rows
  assert.equal(ra.managerId, 'ZZ-A')
  assert.equal(rb.managerId, 'ZZ-B')
  assert.equal(ra.delta, direct.deltaA)
  assert.equal(rb.delta, direct.deltaB)
  assert.equal(ra.delta + rb.delta, 0)
  assert.equal(ra.k, direct.k)
  assert.equal(ra.result, 'win')
  assert.equal(rb.result, 'loss')
  assert.equal(ra.expected + rb.expected, 1)
  assert.equal(ra.fingerprint, matchupFingerprint(m))
  assert.equal(ra.ratingAfter, ra.ratingBefore + ra.delta)
})

test('One Win 與 Fantasy Points 只看勝負，不用類別比例；Head-to-Head 才用', () => {
  const close = { scoreA: 6, scoreB: 4 }
  const h2h = replay([mk({ ...close, scoringType: H2H })]).ratings['ZZ-A'].rating
  const one = replay([mk({ ...close, scoringType: ONE_WIN })]).ratings['ZZ-A'].rating
  const points = replay([mk({ scoreA: 210.5, scoreB: 180, scoringType: POINTS })]).ratings['ZZ-A'].rating
  near(one, 518) // 勝 = S 1，36 × 0.5
  near(points, 518)
  assert.ok(h2h < one, 'Head-to-Head 6:4 的 S 小於完勝')
})

test('季後賽 K × 1.5；兩人 K 不同（一方已過定位期）取平均', () => {
  const playoff = replay([mk({ weekType: 'playoffs', scoreA: 10, scoreB: 0 })])
  near(playoff.ratings['ZZ-A'].rating, 500 + 36 * 1.5 * 0.5)

  // 先讓 ZZ-A 打滿 10 場（對 10 個不同對手），第 11 場對新人 ZZ-N：K = (24 + 36) / 2 = 30
  const dayN = (n) => new Date(Date.UTC(2027, 3, 5 + n * 7)).toISOString().slice(0, 10)
  const warmup = Array.from({ length: 10 }, (_, i) => mk({ endDate: dayN(i), b: `ZZ-W${i}`, scoreA: 5, scoreB: 5, winner: null, isTie: true }))
  const base = replay(warmup)
  assert.equal(base.ratings['ZZ-A'].games, 10)
  const eleventh = mk({ endDate: '2027-12-01', b: 'ZZ-N', scoreA: 10, scoreB: 0 })
  const all = replay([...warmup, eleventh])
  const row = all.rows.find((r) => r.matchupId === eleventh.id && r.managerId === 'ZZ-A')
  assert.equal(row.gamesBefore, 10)
  assert.equal(row.k, 30)
})

test('同一天結束的對戰一律用該日之前的分數：結果與處理順序無關，一位玩家同天兩場（兩個聯盟）都用同一個起始分', () => {
  const day1 = [mk({ leagueId: 'L1', a: 'ZZ-A', b: 'ZZ-B', endDate: '2027-04-05', scoreA: 8, scoreB: 2 }), mk({ leagueId: 'L2', a: 'ZZ-C', b: 'ZZ-D', endDate: '2027-04-05', scoreA: 3, scoreB: 7, winner: 'ZZ-D' })]
  const day2 = [
    mk({ leagueId: 'L1', a: 'ZZ-A', b: 'ZZ-B', endDate: '2027-04-12', scoreA: 6, scoreB: 4 }),
    mk({ leagueId: 'L2', a: 'ZZ-A', b: 'ZZ-D', endDate: '2027-04-12', scoreA: 4, scoreB: 6, winner: 'ZZ-D' }),
    mk({ leagueId: 'L2', a: 'ZZ-B', b: 'ZZ-C', endDate: '2027-04-12', scoreA: 5, scoreB: 5, winner: null, isTie: true }),
  ]
  const forward = replay([...day1, ...day2])
  const reversed = replay([...day2, ...day1].reverse())
  assert.deepEqual(reversed.ratings, forward.ratings)
  assert.deepEqual(reversed.rows, forward.rows)

  // 第二天 ZZ-A 的兩場都用第一天結束後的同一個分數
  const a2 = forward.rows.filter((r) => r.managerId === 'ZZ-A' && r.batchDate === '2027-04-12')
  assert.equal(a2.length, 2)
  assert.equal(a2[0].ratingBefore, a2[1].ratingBefore)
  assert.equal(a2[0].gamesBefore, a2[1].gamesBefore)
  // 不是滾動：ZZ-A 第二天的總變動 = 兩場 delta 相加
  near(forward.ratings['ZZ-A'].rating, a2[0].ratingBefore + a2[0].delta + a2[1].delta)
})

test('守恆：任意多天、多聯盟、新人加入，戰績分總和恆為 500 × 人數', () => {
  let state = 7
  const rand = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296 }
  const players = Array.from({ length: 24 }, (_, i) => `ZZ-P${i}`)
  const types = [H2H, ONE_WIN, POINTS]
  const matchups = []
  for (let day = 0; day < 40; day++) {
    const date = new Date(Date.UTC(2027, 3, 5 + day * 3)).toISOString().slice(0, 10)
    const pool = players.slice(0, Math.min(24, 6 + day)) // 新人逐步加入
    for (let i = 0; i + 1 < pool.length; i += 2) {
      const a = pool[i]
      const b = pool[i + 1]
      const roll = rand()
      matchups.push(mk({
        leagueId: `L${i % 3}`, endDate: date, a, b,
        winner: roll < 0.45 ? a : roll < 0.9 ? b : null, isTie: roll >= 0.9,
        scoreA: Math.floor(rand() * 11), scoreB: Math.floor(rand() * 11), tieCats: Math.floor(rand() * 3),
        weekType: day > 34 ? 'playoffs' : 'regular_season', scoringType: types[i % 3],
      }))
    }
  }
  const out = replay(matchups)
  assert.equal(Object.keys(out.ratings).length, 24)
  near(sumRatings(out.ratings), 500 * 24, 1e-6)
})

test('資料異常的對戰（勝者不是雙方、自己對自己）略過並回報，不影響其他對戰', () => {
  const bad = mk({ winner: 'ZZ-X' })
  const self = mk({ b: 'ZZ-A', winner: 'ZZ-A' })
  const good = mk({ a: 'ZZ-C', b: 'ZZ-D', winner: 'ZZ-C', scoreA: 10, scoreB: 0 })
  const out = replay([bad, self, good])
  assert.deepEqual(out.skipped.map((s) => s.id).sort(), [bad.id, self.id].sort())
  assert.deepEqual(Object.keys(out.ratings).sort(), ['ZZ-C', 'ZZ-D'])
})

test('isSettleable：結束隔天起才算；輪空、未定案、2027 以前都不算；棄隊（缺統計）照常計分', () => {
  const ctx = { today: '2027-04-06' }
  assert.equal(isSettleable(mk({ endDate: '2027-04-05' }), ctx), true, '結束隔天')
  assert.equal(isSettleable(mk({ endDate: '2027-04-06' }), ctx), false, '結束當天還不算')
  assert.equal(isSettleable(mk({ endDate: '2027-04-07' }), ctx), false, '還沒結束')
  assert.equal(isSettleable(mk({ b: null }), ctx), false, '輪空')
  assert.equal(isSettleable(mk({ winner: null, isTie: false }), ctx), false, '未定案')
  assert.equal(isSettleable(mk({ winner: null, isTie: true }), ctx), true, '和局算定案')
  assert.equal(isSettleable(mk({ endDate: '2026-12-31' }), { today: '2027-04-06' }), false, '2026 不回補')
  assert.equal(isSettleable(mk({ endDate: RATING_EPOCH_DATE }), { today: '2027-01-02' }), true)
  // 棄隊：函式完全不看統計列，勝負怎麼定就怎麼算
  assert.equal(isSettleable(mk({ scoreA: 0, scoreB: 0, winner: 'ZZ-A' }), ctx), true)
})

test('categoryShareOf：和局類別算一半；全 0 回傳 null', () => {
  assert.equal(categoryShareOf({ scoreA: 6, scoreB: 3, tieCats: 1 }), 6.5 / 10)
  assert.equal(categoryShareOf({ scoreA: 0, scoreB: 0, tieCats: 0 }), null)
})

test('指紋：任何會改變積分的欄位變動，指紋都不同', () => {
  const m = mk()
  const fp = matchupFingerprint(m)
  for (const change of [{ winner: 'ZZ-B' }, { scoreA: 7 }, { scoreB: 5 }, { tieCats: 1 }, { isTie: true }, { endDate: '2027-04-06' }, { weekType: 'playoffs' }, { scoringType: ONE_WIN }, { b: 'ZZ-Z' }]) {
    assert.notEqual(matchupFingerprint({ ...m, ...change }), fp, JSON.stringify(change))
  }
  assert.equal(matchupFingerprint({ ...m }), fp)
})

test('firstDifferentBatch：完全一致回傳 null；分數被修正時回傳該場的結算日；前面變了後面跟著變', () => {
  const week = (date, a, b, extra = {}) => mk({ endDate: date, a, b, winner: a, scoreA: 6, scoreB: 4, ...extra })
  const base = [week('2027-04-05', 'ZZ-A', 'ZZ-B'), week('2027-04-12', 'ZZ-A', 'ZZ-C'), week('2027-04-19', 'ZZ-B', 'ZZ-C'), week('2027-04-26', 'ZZ-A', 'ZZ-B')]
  const stored = replay(base).rows
  assert.equal(firstDifferentBatch(stored, replay(base).rows), null)

  // 第 2 批的分數被修正（勝者改變）→ 從第 2 批起不同；第 1 批不受影響
  const fixed = base.map((m, i) => (i === 1 ? { ...m, winner: 'ZZ-C', scoreA: 4, scoreB: 6 } : m))
  assert.equal(firstDifferentBatch(stored, replay(fixed).rows), '2027-04-12')

  // 少了一場（之前定案、現在沒了）
  assert.equal(firstDifferentBatch(stored, replay(base.filter((_, i) => i !== 2)).rows), '2027-04-19')
  // 多了一場較早結束的對戰（之前沒定案、現在定案）→ 從它的結算日起
  const late = week('2027-04-05', 'ZZ-D', 'ZZ-E')
  assert.equal(firstDifferentBatch(stored, replay([...base, late]).rows), '2027-04-05')
  // 資料庫是空的（第一次）→ 最早的結算日
  assert.equal(firstDifferentBatch([], replay(base).rows), '2027-04-05')
  // 重放結果是空的（全部不算了）→ 已存的最早一批
  assert.equal(firstDifferentBatch(stored, []), '2027-04-05')
})

test('sameRow：浮點誤差 1e-9 以內視為相同', () => {
  const [row] = replay([mk()]).rows
  assert.equal(sameRow(row, { ...row, delta: row.delta + 1e-12 }), true)
  assert.equal(sameRow(row, { ...row, delta: row.delta + 1e-3 }), false)
})

test('diffRatings：只列有差異的，並列出不再存在的玩家', () => {
  const computed = { 'ZZ-A': { rating: 510, games: 3, lastBatchDate: '2027-04-12' }, 'ZZ-B': { rating: 490, games: 3, lastBatchDate: '2027-04-12' } }
  const stored = [
    { managerId: 'ZZ-A', rating: 510, games: 3, lastBatchDate: '2027-04-12' },
    { managerId: 'ZZ-B', rating: 489, games: 3, lastBatchDate: '2027-04-12' },
    { managerId: 'ZZ-GONE', rating: 505, games: 1, lastBatchDate: '2027-04-05' },
  ]
  const { upsert, remove } = diffRatings(stored, computed)
  assert.deepEqual(upsert.map((r) => r.managerId), ['ZZ-B'])
  assert.deepEqual(remove, ['ZZ-GONE'])
})

// #491：下面三組測試鎖住「只有這個欄位不同」的情況（原本的測試中，這些欄位變動時分數欄位通常也跟著變，所以拿掉比對也不會失敗）

test('sameRow：只有指紋不同（其他欄位都一樣）就不算相同；只有結算前場數不同也不算', () => {
  const [row] = replay([mk()]).rows
  assert.equal(sameRow(row, { ...row }), true)
  assert.equal(sameRow(row, { ...row, fingerprint: `${row.fingerprint}x` }), false, '只有 fingerprint 不同')
  assert.equal(sameRow(row, { ...row, gamesBefore: row.gamesBefore + 1 }), false, '只有 gamesBefore 不同')
  assert.equal(sameRow(row, { ...row, result: 'loss' }), false, '只有結果不同')
})

test('diffRatings：只有場數不同（分數與最後結算日都一樣）也要列入更新；只有最後結算日不同也是', () => {
  const computed = { 'ZZ-A': { rating: 510, games: 4, lastBatchDate: '2027-04-12' } }
  const same = [{ managerId: 'ZZ-A', rating: 510, games: 4, lastBatchDate: '2027-04-12' }]
  assert.deepEqual(diffRatings(same, computed), { upsert: [], remove: [] })
  const onlyGames = diffRatings([{ ...same[0], games: 3 }], computed)
  assert.deepEqual(onlyGames.upsert.map((r) => [r.managerId, r.games]), [['ZZ-A', 4]], '只有 games 不同')
  const onlyDate = diffRatings([{ ...same[0], lastBatchDate: '2027-04-05' }], computed)
  assert.deepEqual(onlyDate.upsert.map((r) => r.managerId), ['ZZ-A'], '只有 lastBatchDate 不同')
})

test('is_tie = true 且 winner 有值：一律視為和局（雙方 tie、分數按和局算），與 PR 1 報告「季後賽和局的 tiebreak 一律視為和局」一致', () => {
  // 資料庫目前不會出現這種列（update_matchup_scores 會把和局的勝者清成 NULL），這裡固定行為，避免日後被改成「有勝者就算勝」
  const tied = mk({ winner: 'ZZ-A', isTie: true, scoreA: 5, scoreB: 5, weekType: 'playoffs' })
  const { rows, ratings } = replay([tied])
  assert.deepEqual(rows.map((r) => r.result), ['tie', 'tie'])
  assert.equal(rows[0].score, 0.5)
  assert.equal(rows[1].score, 0.5)
  near(ratings['ZZ-A'].rating, 500)
  near(ratings['ZZ-B'].rating, 500)
  assert.equal(isSettleable(tied, { today: '2027-04-06' }), true)
  // 指紋也要區分「和局但勝者有值」與「和局、勝者清空」（資料庫之後把勝者清掉時要被偵測到並重算）
  assert.notEqual(matchupFingerprint(tied), matchupFingerprint({ ...tied, winner: null }))
})
