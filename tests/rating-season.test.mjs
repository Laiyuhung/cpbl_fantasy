import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'
import { createFakeRatingRepo, dbMatchup } from './rating-fake-repo.mjs'

// 季末拉回 25%（#484 第四節，PR 5）＋ 重寫大小保護（#501）。只用 ZZ 假玩家與假聯盟。

const fakeDb = installFakeDb()
after(() => fakeDb.restore())
const { replay, seasonBoundaries, sameRow } = await import('../src/lib/shared/ratingReplay.js')
const { seasonRegression: regress } = await import('../src/lib/shared/rating.js')
const { createSettleRatings, estimateRewriteBytes, historyToDb, MAX_REWRITE_BYTES } = await import('../src/lib/server/domains/rating/service.js')

const H2H = 'Head-to-Head'
const ON = async () => ({ value: true, error: null })

// 固定種子的亂數（mulberry32）
const rng = (seed) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const m = (id, endDate, a, b, winner, over = {}) => ({
  id, leagueId: 'L1', weekNumber: 1, weekType: 'regular_season', endDate, a, b, winner, isTie: false, scoreA: 6, scoreB: 4, tieCats: 0, scoringType: H2H, ...over,
})
const sum = (res) => Object.values(res.ratings).reduce((s, r) => s + r.rating, 0)
const N = (res) => Object.keys(res.ratings).length

test('seasonBoundaries：epoch 之後每年的 1 月 1 日（≤ today）；沒給 today 沒有邊界；2027 年內沒有邊界', () => {
  assert.deepEqual(seasonBoundaries({ today: '2027-12-31' }), [])
  assert.deepEqual(seasonBoundaries({ today: '2028-01-01' }), ['2028-01-01'])
  assert.deepEqual(seasonBoundaries({ today: '2027-12-31', epoch: '2027-01-01' }), [])
  assert.deepEqual(seasonBoundaries({ today: '2030-06-01' }), ['2028-01-01', '2029-01-01', '2030-01-01'])
  assert.deepEqual(seasonBoundaries({}), [])
  assert.deepEqual(seasonBoundaries({ epoch: '2026-01-01', today: '2027-02-01' }), ['2027-01-01'], 'epoch 可覆寫（離線驗證 2026 資料用）')
})

test('沒有跨季：給 seasonRegression 但 today 還在 2027，結果與不給逐位元相同；seasonEvents 是空的', () => {
  const ms = [m('a1', '2027-04-11', 'ZZ-A', 'ZZ-B', 'ZZ-A'), m('a2', '2027-04-18', 'ZZ-A', 'ZZ-C', 'ZZ-C')]
  const plain = replay(ms)
  const withSeason = replay(ms, { seasonRegression: { today: '2027-12-31' } })
  assert.deepEqual(withSeason.rows, plain.rows)
  assert.deepEqual(withSeason.ratings, plain.ratings)
  assert.deepEqual(withSeason.seasonEvents, [])
  assert.deepEqual(plain.seasonEvents, [], '不給 seasonRegression 時也有這個欄位（空陣列）')
})

test('跨季：邊界之後的第一批用「已拉回 25%」的分數；場數與最後結算日不動；歷史列只在邊界之後的列受影響', () => {
  const ms = [
    m('a1', '2027-04-11', 'ZZ-A', 'ZZ-B', 'ZZ-A'),
    m('a2', '2027-04-18', 'ZZ-A', 'ZZ-C', 'ZZ-A'),
    m('b1', '2028-04-09', 'ZZ-A', 'ZZ-B', 'ZZ-B'),
  ]
  const before = replay(ms.slice(0, 2))
  const out = replay(ms, { seasonRegression: { today: '2028-04-10' } })
  assert.deepEqual(out.seasonEvents, [{ date: '2028-01-01', retain: 0.75 }])
  // 2027 的列與沒有跨季時完全相同
  assert.deepEqual(out.rows.filter((r) => r.batchDate < '2028-01-01'), before.rows)
  // 2028 第一場：ratingBefore = 拉回後的分數，gamesBefore 不重置（沒有重新進入定位期）
  for (const id of ['ZZ-A', 'ZZ-B']) {
    const row = out.rows.find((r) => r.matchupId === 'b1' && r.managerId === id)
    assert.equal(row.ratingBefore, regress(before.ratings[id].rating))
    assert.equal(row.gamesBefore, before.ratings[id].games)
  }
  assert.equal(out.ratings['ZZ-C'].rating, regress(before.ratings['ZZ-C'].rating) , 'ZZ-C 沒有出賽也被拉回')
  assert.equal(out.ratings['ZZ-C'].games, before.ratings['ZZ-C'].games)
  assert.equal(out.ratings['ZZ-C'].lastBatchDate, '2027-04-18', 'lastBatchDate 不動')
})

test('邊界之後完全沒有對戰：在最後補套用（休賽季的目前分數在邊界當天就已拉回）；隔幾年就拉回幾次', () => {
  const ms = [m('a1', '2027-04-11', 'ZZ-A', 'ZZ-B', 'ZZ-A')]
  const base = replay(ms).ratings
  const jan = replay(ms, { seasonRegression: { today: '2028-01-01' } })
  assert.equal(jan.ratings['ZZ-A'].rating, regress(base['ZZ-A'].rating))
  const dec = replay(ms, { seasonRegression: { today: '2027-12-31' } })
  assert.equal(dec.ratings['ZZ-A'].rating, base['ZZ-A'].rating, '12/31 還沒到邊界')
  const three = replay(ms, { seasonRegression: { today: '2030-03-01' } })
  assert.equal(three.ratings['ZZ-A'].rating, regress(regress(regress(base['ZZ-A'].rating))))
  assert.equal(three.seasonEvents.length, 3)
  assert.ok(Math.abs(sum(three) - 500 * N(three)) < 1e-9)
})

test('邊界當天的對戰算新賽季（邊界在批次之前套用）；也可以自訂邊界', () => {
  const ms = [m('a1', '2027-12-30', 'ZZ-A', 'ZZ-B', 'ZZ-A'), m('a2', '2028-01-01', 'ZZ-A', 'ZZ-B', 'ZZ-B')]
  const out = replay(ms, { seasonRegression: { today: '2028-02-01' } })
  const prev = replay([ms[0]]).ratings['ZZ-A'].rating
  assert.equal(out.rows.find((r) => r.matchupId === 'a2' && r.managerId === 'ZZ-A').ratingBefore, regress(prev))
  const custom = replay(ms, { seasonRegression: { boundaries: ['2027-12-31'] } })
  assert.deepEqual(custom.seasonEvents.map((e) => e.date), ['2027-12-31'])
  assert.equal(custom.rows.find((r) => r.matchupId === 'a2' && r.managerId === 'ZZ-A').ratingBefore, regress(prev))
})

test('守恆：拉回 25% 前後 sum(戰績分) = 500 × 人數；多季、多聯盟、新人、定位期、季後賽、錨點拉回（有／沒有實力分混合）', () => {
  for (const seed of [1, 7, 42]) {
    const r = rng(seed)
    const ids = Array.from({ length: 24 }, (_, i) => `ZZ-P${i}`)
    const ms = []
    let id = 0
    for (const year of [2027, 2028, 2029]) {
      for (let week = 0; week < 8; week++) {
        const d = new Date(Date.UTC(year, 3, 5 + week * 7))
        const endDate = d.toISOString().slice(0, 10)
        for (const [league, pool] of [['L1', ids.slice(0, 12)], ['L2', ids.slice(8)]]) {
          const avail = [...pool].filter((p) => year > 2027 || r() > 0.2 || p < 'ZZ-P5')
          avail.sort(() => r() - 0.5)
          for (let i = 0; i + 1 < avail.length; i += 2) {
            const aWins = r() > 0.45
            ms.push(m(`m${id++}`, endDate, avail[i], avail[i + 1], aWins ? avail[i] : avail[i + 1], { leagueId: league, weekType: week === 7 ? 'playoffs' : 'regular_season', scoreA: aWins ? 7 : 3, scoreB: aWins ? 3 : 7 }))
          }
        }
      }
    }
    const skillAt = () => new Map(ids.filter((_, i) => i % 3 !== 0).map((p, i) => [p, 500 + ((i * 37) % 120) - 60]))
    const skill = { at: skillAt, leagueMembers: new Map([['L1', ids.slice(0, 12)], ['L2', ids.slice(8)]]) }
    for (const opts of [{}, { skill }]) {
      const out = replay(ms, { ...opts, seasonRegression: { today: '2030-02-01' } })
      assert.equal(out.seasonEvents.length, 3)
      assert.ok(Math.abs(sum(out) - 500 * N(out)) < 1e-9, `seed ${seed} 總和守恆（${Object.keys(opts).length ? '含錨點' : '純 Elo'}）`)
      // 與處理順序無關、重放兩次相同
      const shuffled = [...ms].sort(() => r() - 0.5)
      assert.deepEqual(replay(shuffled, { ...opts, seasonRegression: { today: '2030-02-01' } }), out)
      assert.deepEqual(replay(ms, { ...opts, seasonRegression: { today: '2030-02-01' } }), out)
      // 每個邊界前後：把同一份對戰截斷在邊界前，總和同樣守恆
      const upTo2027 = replay(ms.filter((x) => x.endDate < '2028-01-01'), opts)
      assert.ok(Math.abs(sum(upTo2027) - 500 * N(upTo2027)) < 1e-9)
    }
  }
})

test('分數往 500 靠攏：高於 500 的變低、低於 500 的變高，距離 500 剛好 75%；一個賽季內（沒有跨季）完全不受影響', () => {
  const ms = Array.from({ length: 6 }, (_, i) => m(`x${i}`, `2027-0${4 + (i % 3)}-1${i}`, 'ZZ-A', 'ZZ-B', 'ZZ-A'))
  const base = replay(ms).ratings
  const after = replay(ms, { seasonRegression: { today: '2028-06-01' } }).ratings
  for (const id of ['ZZ-A', 'ZZ-B']) {
    assert.ok(Math.abs((after[id].rating - 500) - 0.75 * (base[id].rating - 500)) < 1e-9)
    assert.equal(Math.sign(after[id].rating - 500), Math.sign(base[id].rating - 500))
  }
})

// ───────── 服務層 ─────────
const dbRows = () => [
  dbMatchup({ id: 'mm-a1', end_date: '2027-04-11', manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A' }),
  dbMatchup({ id: 'mm-a2', end_date: '2027-04-18', manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-C', winner_manager_id: 'ZZ-C', score_a: 3, score_b: 7 }),
]
const makeSvc = (opts = {}, extra = {}) => {
  const repo = createFakeRatingRepo({ matchups: dbRows(), scoring: { L1: H2H }, ...extra })
  return { repo, settle: createSettleRatings({ repo, readFlagFn: ON, seasonStart: '2027-01-01', ...opts }) }
}

test('服務：2027 年內結算不受季末拉回影響；過了 2028-01-01 只更新目前戰績分（歷史列不動），並在排程紀錄註明；再跑一次沒有變動', async () => {
  const { repo, settle } = makeSvc()
  await settle({ now: new Date('2027-12-31T12:00:00Z') })
  const hist = JSON.stringify(repo.state.history)
  const ratings27 = Object.fromEntries(repo.state.ratings.map((r) => [r.manager_id, r.rating]))
  assert.ok(Math.abs(Object.values(ratings27).reduce((s, v) => s + v, 0) - 1500) < 1e-9)

  const out = await settle({ now: new Date('2028-01-01T17:00:00Z') }) // 台灣 2028-01-02 01:00
  assert.equal(out.ok, true)
  assert.equal(out.seasonEvents, 1)
  assert.equal(JSON.stringify(repo.state.history), hist, '歷史列完全不動（拉回只影響目前戰績分與之後的結算）')
  for (const r of repo.state.ratings) assert.ok(Math.abs(r.rating - regress(ratings27[r.manager_id])) < 1e-9)
  assert.ok(Math.abs(repo.state.ratings.reduce((s, r) => s + r.rating, 0) - 1500) < 1e-9, '守恆')
  assert.match(repo.state.cronRuns.at(-1).detail, /已套用季末拉回 1 次/)
  const again = await settle({ now: new Date('2028-01-02T17:00:00Z') })
  assert.equal(again.ok, true)
  assert.equal(again.ratingsUpdated, 0, '第二次沒有變動（冪等）')
  assert.equal(again.historyWritten, 0)
})

test('服務：2028 賽季的第一批對戰接在拉回後的分數上；已過定位期的玩家場數不重置', async () => {
  const rows = [...dbRows(), dbMatchup({ id: 'mm-b1', end_date: '2028-04-09', manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-B', score_a: 4, score_b: 6 })]
  const { repo, settle } = makeSvc({}, { matchups: rows })
  await settle({ now: new Date('2028-04-10T16:30:00Z') })
  const h = repo.state.history.filter((r) => r.matchup_id === 'mm-b1')
  const prevA = repo.state.history.filter((r) => r.manager_id === 'ZZ-A' && r.matchup_id === 'mm-a2')[0]
  assert.ok(Math.abs(h.find((r) => r.manager_id === 'ZZ-A').rating_before - regress(prevA.rating_after)) < 1e-9)
  assert.equal(h.find((r) => r.manager_id === 'ZZ-A').games_before, 2)
  assert.ok(Math.abs(repo.state.ratings.reduce((s, r) => s + r.rating, 0) - 1500) < 1e-9)
})

// ───────── 大小保護（#501） ─────────
test('estimateRewriteBytes：抽樣估算與完整序列化相差在 ±15% 內；空陣列是 0；不會序列化整批', () => {
  assert.equal(estimateRewriteBytes([]), 0)
  const rows = Array.from({ length: 5000 }, (_, i) => historyToDb({
    matchupId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, managerId: `00000000-0000-4000-9000-${String(i * 7).padStart(12, '0')}`,
    opponentId: `00000000-0000-4000-a000-${String(i * 3).padStart(12, '0')}`, leagueId: '00000000-0000-4000-b000-000000000001', weekNumber: 1 + (i % 20),
    batchDate: '2027-04-11', ratingBefore: 500 + i / 7, ratingAfter: 500 + i / 7 + 0.123456789, gamesBefore: i % 30, expected: 0.5123456789, score: 0.7, k: 24.123456, delta: 3.14159265,
    playoff: false, scoringType: H2H, result: 'win', fingerprint: `a|b|c|0|6|4|0|regular_season|2027-04-11|${H2H}`, lsiMultiplier: 1.0123, anchorPull: 0.5,
  }))
  const full = Buffer.byteLength(JSON.stringify(rows), 'utf8')
  const est = estimateRewriteBytes(rows)
  assert.ok(est >= full * 0.95 && est <= full * 1.25, `估算 ${est} vs 實際 ${full}`)
  let serialized = 0
  const spy = rows.map((r, i) => (i % 70 === 0 ? { ...r, toJSON() { serialized++; return r } } : r))
  estimateRewriteBytes(spy)
  assert.ok(serialized <= 64, `只抽樣序列化 ${serialized} 列`)
  assert.equal(MAX_REWRITE_BYTES, 8 * 1024 * 1024)
})

test('服務：要重寫的歷史列超過位元組上限就明確失敗、寫進排程紀錄、不送出請求；列數上限仍是第二道保護', async () => {
  const { repo, settle } = makeSvc({ maxRewriteBytes: 200 })
  const out = await settle({ now: new Date('2027-04-18T16:30:00Z') })
  assert.equal(out.ok, false)
  assert.equal(repo.callsTo('applyReplay').length, 0, '沒有送出請求')
  assert.equal(repo.state.history.length, 0)
  const run = repo.state.cronRuns.at(-1)
  assert.equal(run.ok, false)
  assert.match(run.error, /MB（\d+ 列），超過單次上限/)

  const rows = makeSvc({ maxRewriteRows: 2, maxRewriteBytes: 1e12 })
  const out2 = await rows.settle({ now: new Date('2027-04-18T16:30:00Z') })
  assert.equal(out2.ok, false)
  assert.match(rows.repo.state.cronRuns.at(-1).error, /超過單次上限 2/)

  const fine = makeSvc()
  assert.equal((await fine.settle({ now: new Date('2027-04-18T16:30:00Z') })).ok, true)
})

test('sameRow 仍然只看歷史列（季末拉回不進歷史列）', () => {
  const a = { matchupId: 'x', managerId: 'y', opponentId: 'z', leagueId: 'L', batchDate: '2027-04-11', weekNumber: 1, fingerprint: 'f', result: 'win', playoff: false, scoringType: H2H, gamesBefore: 0, ratingBefore: 500, ratingAfter: 510, k: 36, expected: 0.5, score: 1, delta: 18 }
  assert.ok(sameRow(a, { ...a }))
})
