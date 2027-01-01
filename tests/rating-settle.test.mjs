import test, { mock, after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'
import { createFakeRatingRepo, dbMatchup } from './rating-fake-repo.mjs'

// 服務會 import 真的 repo（supabaseAdmin）；先裝假的資料庫（也設好環境變數），結算本身用記憶體假 repo。
const fakeDb = installFakeDb()
after(() => fakeDb.restore())
const { createSettleRatings, MAX_REWRITE_ROWS, MAX_ATTEMPTS } = await import('../src/lib/server/domains/rating/service.js')
const { settleMatchup } = await import('../src/lib/shared/rating.js')

// 結算服務（#484 PR 3）：用記憶體假 repo 驗證「整批重放 → 和已存結果比對 → 只改有差的」。只用 ZZ 假玩家與假聯盟。

const H2H = 'Head-to-Head'
const ON = async () => ({ value: true, error: null })
const OFF = async () => ({ value: false, error: null })
// 台灣 2027-04-06 00:30（UTC 04-05 16:30）：2027-04-05 結束的對戰「隔天」可以結算
const TUE = new Date('2027-04-05T16:30:00Z')

const make = (opts = {}, flag = ON) => {
  const repo = createFakeRatingRepo({ scoring: { L1: H2H, L2: H2H, LT: H2H }, ...opts })
  return { repo, settle: createSettleRatings({ repo, readFlagFn: flag }) }
}
const day = (n) => new Date(Date.UTC(2027, 3, 5 + n * 7)).toISOString().slice(0, 10) // 04-05、04-12、04-19…
const afterDay = (n) => new Date(`${day(n)}T16:30:00Z`) // 該日結束後隔天 00:30（台灣）
const sum = (repo) => repo.state.ratings.reduce((s, r) => s + r.rating, 0)
const snapshot = (repo) => JSON.stringify({ h: repo.state.history.map(({ id, settled_at, ...r }) => r).sort((a, b) => (a.batch_date + a.matchup_id + a.manager_id < b.batch_date + b.matchup_id + b.manager_id ? -1 : 1)), r: repo.state.ratings.map(({ updated_at, ...r }) => r).sort((a, b) => (a.manager_id < b.manager_id ? -1 : 1)) })

// 四週的小賽季：A、B、C、D 兩個聯盟交錯
const season = () => [
  dbMatchup({ id: 'w1a', league_id: 'L1', end_date: day(0), manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A', score_a: 8, score_b: 2 }),
  dbMatchup({ id: 'w1b', league_id: 'L2', end_date: day(0), manager_id_a: 'ZZ-C', manager_id_b: 'ZZ-D', winner_manager_id: 'ZZ-D', score_a: 3, score_b: 7 }),
  dbMatchup({ id: 'w2a', league_id: 'L1', end_date: day(1), manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-C', winner_manager_id: 'ZZ-C', score_a: 4, score_b: 6 }),
  dbMatchup({ id: 'w2b', league_id: 'L2', end_date: day(1), manager_id_a: 'ZZ-B', manager_id_b: 'ZZ-D', winner_manager_id: null, is_tie: true, score_a: 5, score_b: 5 }),
  dbMatchup({ id: 'w3a', league_id: 'L1', end_date: day(2), manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-D', winner_manager_id: 'ZZ-A', score_a: 6, score_b: 4, week_type: 'playoffs' }),
  dbMatchup({ id: 'w3b', league_id: 'L2', end_date: day(2), manager_id_a: 'ZZ-B', manager_id_b: 'ZZ-C', winner_manager_id: 'ZZ-B', score_a: 7, score_b: 3 }),
]

test('開關關閉：什麼都不算也不寫資料表，只在 cron_business_runs 記一筆沒有結算', async () => {
  const { repo, settle } = make({ matchups: season() }, OFF)
  const out = await settle({ now: afterDay(3) })
  assert.deepEqual(out, { ok: true, skipped: 'disabled' })
  assert.equal(repo.state.history.length, 0)
  assert.equal(repo.state.ratings.length, 0)
  assert.equal(repo.calls.length, 0, '連對戰都不讀')
  assert.equal(repo.state.cronRuns.length, 1)
  assert.equal(repo.state.cronRuns[0].ok, true)
  assert.match(repo.state.cronRuns[0].detail, /關閉/)
})

test('讀不到開關：回報失敗並記錄，不寫資料表', async () => {
  const { repo, settle } = make({ matchups: season() }, async () => ({ value: false, error: { message: '連不上' } }))
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.ok, false)
  assert.equal(repo.state.history.length, 0)
  assert.equal(repo.state.cronRuns[0].ok, false)
})

test('結算結果與 rating.js 一致：第一場雙方都在定位期，8:2 完勝 +18／−18，每場雙方各一列', async () => {
  const { repo, settle } = make({ matchups: [season()[0]] })
  const out = await settle({ now: afterDay(0) })
  assert.equal(out.ok, true)
  assert.equal(out.matchups, 1)
  assert.equal(repo.state.history.length, 2)
  const direct = settleMatchup({ ratingA: 500, ratingB: 500, gamesA: 0, gamesB: 0, scoringType: H2H, result: 'win', catShare: 0.8 })
  const a = repo.state.history.find((r) => r.manager_id === 'ZZ-A')
  assert.equal(a.delta, direct.deltaA)
  assert.equal(a.rating_before, 500)
  assert.equal(a.games_before, 0)
  assert.equal(a.batch_date, day(0))
  assert.equal(a.result, 'win')
  assert.deepEqual(repo.state.ratings.map((r) => [r.manager_id, r.games, r.last_batch_date]).sort(), [['ZZ-A', 1, day(0)], ['ZZ-B', 1, day(0)]])
  assert.equal(repo.state.cronRuns.at(-1).ok, true)
})

test('結束隔天才結算：結束當天、還沒結束的都不算（用 mock.timers 控制「現在」）', async () => {
  const { repo, settle } = make({ matchups: [season()[0]] })
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-04-05T15:59:00Z') }) // 台灣 04-05 23:59，結束當天
  try {
    let out = await settle()
    assert.equal(out.matchups, 0)
    assert.equal(repo.state.history.length, 0)
    mock.timers.setTime(new Date('2027-04-05T16:00:00Z').getTime()) // 台灣 04-06 00:00，隔天
    out = await settle()
    assert.equal(out.matchups, 1)
    assert.equal(repo.state.history.length, 2)
  } finally {
    mock.timers.reset()
  }
})

test('未定案（沒勝者也不是和局）、輪空、2027 以前結束的對戰都不算', async () => {
  const matchups = [
    dbMatchup({ id: 'u1', winner_manager_id: null, is_tie: false }),
    dbMatchup({ id: 'u2', manager_id_b: null }),
    dbMatchup({ id: 'u3', end_date: '2026-10-04' }),
    dbMatchup({ id: 'ok', manager_id_a: 'ZZ-C', manager_id_b: 'ZZ-D', winner_manager_id: 'ZZ-C' }),
  ]
  const { repo, settle } = make({ matchups })
  // 假 repo 平常會像資料庫一樣濾掉輪空；這裡刻意放進來，確認服務自己也不會算
  const original = repo.listMatchups.bind(repo)
  repo.listMatchups = async (f, b) => {
    const r = await original(f, b)
    return { data: [...r.data, dbMatchup({ id: 'u2b', manager_id_b: null })], error: null }
  }
  const out = await settle({ now: afterDay(0) })
  assert.equal(out.matchups, 1)
  assert.deepEqual([...new Set(repo.state.history.map((r) => r.matchup_id))], ['ok'])
})

test('棄隊對戰照常計分（服務不看統計列，勝負怎麼定就怎麼算，連 0:0 也算）', async () => {
  const forfeit = dbMatchup({ id: 'ff', manager_id_a: 'ZZ-C', manager_id_b: 'ZZ-D', winner_manager_id: 'ZZ-C', score_a: 0, score_b: 0 })
  const { repo, settle } = make({ matchups: [forfeit] })
  await settle({ now: afterDay(0) })
  assert.equal(repo.state.history.length, 2)
  assert.ok(repo.state.history.find((r) => r.manager_id === 'ZZ-C').delta > 0)
})

test('測試聯盟（含續開出來、同樣標記的聯盟）不計分；聯盟之後才被標為測試，已結算的列會被移除', async () => {
  const matchups = [...season(), dbMatchup({ id: 'tt', league_id: 'LT', manager_id_a: 'ZZ-T1', manager_id_b: 'ZZ-T2', winner_manager_id: 'ZZ-T1' })]
  const { repo, settle } = make({ matchups, testLeagues: ['LT'] })
  await settle({ now: afterDay(3) })
  assert.ok(!repo.state.history.some((r) => r.league_id === 'LT'))
  assert.ok(!repo.state.ratings.some((r) => r.manager_id.startsWith('ZZ-T')))

  // L2 後來被標成測試聯盟：整批重放後，L2 的列刪掉、其他人的分數跟著改變
  const before = snapshot(repo)
  repo.state.testLeagues.push('L2')
  const out = await settle({ now: afterDay(3) })
  assert.ok(!repo.state.history.some((r) => r.league_id === 'L2'))
  assert.notEqual(snapshot(repo), before)
  assert.equal(out.fromBatch, day(0))
})

test('冪等：同一天重複執行不會重複加分，第二次一列都不寫', async () => {
  const { repo, settle } = make({ matchups: season() })
  const first = await settle({ now: afterDay(3) })
  assert.equal(first.historyWritten, 12)
  const state1 = snapshot(repo)
  const writes = () => repo.callsTo('applyReplay').length
  const w1 = writes()
  const second = await settle({ now: afterDay(3) })
  assert.equal(second.fromBatch, null)
  assert.equal(second.historyWritten, 0)
  assert.equal(second.ratingsUpdated, 0)
  assert.equal(writes(), w1, '沒有任何寫入呼叫')
  assert.equal(w1, 1, '第一次結算只有一次寫入呼叫（單一交易）')
  assert.equal(snapshot(repo), state1)
})

test('逐日累積：每天結算一次的結果，等於一次整批重放（歷史一天一天長出來）', async () => {
  const { repo: daily, settle: dailySettle } = make({ matchups: season() })
  for (const n of [0, 1, 2, 3]) await dailySettle({ now: afterDay(n) })
  const { repo: once, settle: onceSettle } = make({ matchups: season() })
  await onceSettle({ now: afterDay(3) })
  assert.equal(snapshot(daily), snapshot(once))
})

test('同週結算與對戰順序無關：把對戰列打亂順序，結果完全一樣', async () => {
  const { repo: a, settle: sa } = make({ matchups: season() })
  const { repo: b, settle: sb } = make({ matchups: season().reverse() })
  await sa({ now: afterDay(3) })
  await sb({ now: afterDay(3) })
  assert.equal(snapshot(a), snapshot(b))
})

test('分數被修正：從那一批起整批改寫，前面的批次不動，結果等於「用修正後資料從頭重放」', async () => {
  const { repo, settle } = make({ matchups: season() })
  await settle({ now: afterDay(3) })
  const day0Rows = repo.state.history.filter((r) => r.batch_date === day(0)).map((r) => ({ ...r }))

  // 第 2 批（day(1)）的 w2a：update_matchup_scores 在 7 天內重算，勝者從 C 變成 A
  const w2a = repo.state.matchups.find((m) => m.id === 'w2a')
  Object.assign(w2a, { winner_manager_id: 'ZZ-A', score_a: 7, score_b: 3 })
  const applyBefore = repo.callsTo('applyReplay').length
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.fromBatch, day(1))
  assert.equal(repo.callsTo('applyReplay').length, applyBefore + 1, '整個重寫只有一次呼叫（一個交易）')
  const call = repo.callsTo('applyReplay').at(-1).args[0]
  assert.equal(call.fromDate, day(1))
  // 只重寫 day(1) 起的列（8 列），不碰 day(0)
  assert.equal(call.history.length, 8)
  assert.ok(call.history.every((r) => r.batch_date >= day(1)))
  assert.deepEqual(repo.state.history.filter((r) => r.batch_date === day(0)).map((r) => ({ ...r })), day0Rows)

  // 結果等同「用修正後的對戰，從頭完整重放」
  const fresh = make({ matchups: repo.state.matchups })
  await fresh.settle({ now: afterDay(3) })
  assert.equal(snapshot(repo), snapshot(fresh.repo))
  // 後面批次（沒被修正的 day(2)）的分數也跟著變了
  const w3 = repo.state.history.find((r) => r.matchup_id === 'w3a' && r.manager_id === 'ZZ-A')
  assert.ok(w3)
})

test('更早結束的對戰晚了才定案：從它的結算日起整批重算', async () => {
  const late = dbMatchup({ id: 'late', league_id: 'L2', end_date: day(0), manager_id_a: 'ZZ-E', manager_id_b: 'ZZ-F', winner_manager_id: null, is_tie: false })
  const { repo, settle } = make({ matchups: [...season(), late] })
  await settle({ now: afterDay(3) })
  assert.ok(!repo.state.history.some((r) => r.matchup_id === 'late'))
  Object.assign(repo.state.matchups.find((m) => m.id === 'late'), { winner_manager_id: 'ZZ-E' })
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.fromBatch, day(0))
  assert.ok(repo.state.history.some((r) => r.matchup_id === 'late'))
  assert.ok(repo.state.ratings.some((r) => r.manager_id === 'ZZ-E'))
})

test('守恆：manager_ratings 的總和恆為 500 × 人數（含重算之後）', async () => {
  const { repo, settle } = make({ matchups: season() })
  await settle({ now: afterDay(3) })
  assert.equal(repo.state.ratings.length, 4)
  assert.ok(Math.abs(sum(repo) - 2000) < 1e-6)
  Object.assign(repo.state.matchups.find((m) => m.id === 'w2a'), { winner_manager_id: 'ZZ-A' })
  await settle({ now: afterDay(3) })
  assert.ok(Math.abs(sum(repo) - 2000) < 1e-6)
})

test('寫入失敗：回報失敗並記錄，資料表完全沒有改動（不會留下缺列），下一次執行補齊，最後結果與一次成功相同', async () => {
  const { repo, settle } = make({ matchups: season() })
  repo.failNext('applyReplay')
  const bad = await settle({ now: afterDay(3) })
  assert.equal(bad.ok, false)
  assert.equal(repo.state.cronRuns.at(-1).ok, false)
  assert.match(repo.state.cronRuns.at(-1).error, /寫入結算失敗/)
  assert.equal(repo.state.history.length, 0)
  assert.equal(repo.state.ratings.length, 0)

  const good = await settle({ now: afterDay(3) })
  assert.equal(good.ok, true)
  const clean = make({ matchups: season() })
  await clean.settle({ now: afterDay(3) })
  assert.equal(snapshot(repo), snapshot(clean.repo))
})

test('重寫途中失敗：已存的歷史與 manager_ratings 原封不動（沒有缺列），下一次執行才改寫完成', async () => {
  const { repo, settle } = make({ matchups: season() })
  await settle({ now: afterDay(3) })
  const before = snapshot(repo)
  const idsBefore = repo.state.history.map((r) => r.id).sort()

  Object.assign(repo.state.matchups.find((m) => m.id === 'w2a'), { winner_manager_id: 'ZZ-A', score_a: 7, score_b: 3 })
  repo.failNext('applyReplay')
  const bad = await settle({ now: afterDay(3) })
  assert.equal(bad.ok, false)
  assert.equal(snapshot(repo), before, '失敗時歷史與 manager_ratings 都沒變')
  assert.deepEqual(repo.state.history.map((r) => r.id).sort(), idsBefore, '沒有任何列被刪掉或換掉')
  assert.equal(repo.state.history.length, 12, '沒有缺列')

  const good = await settle({ now: afterDay(3) })
  assert.equal(good.ok, true)
  assert.equal(good.fromBatch, day(1))
  const clean = make({ matchups: repo.state.matchups })
  await clean.settle({ now: afterDay(3) })
  assert.equal(snapshot(repo), snapshot(clean.repo))
})

test('兩次結算交錯：A 讀完之後 B 先寫完，A 寫入時發現指紋不符（stale）→ 重新讀取、重放，不會用過時結果覆蓋，也不會重複列', async () => {
  const { repo, settle } = make({ matchups: season() })
  const settleB = createSettleRatings({ repo, readFlagFn: ON })
  repo.beforeApply = async () => {
    repo.beforeApply = null
    const b = await settleB({ now: afterDay(3) }) // B 在 A 讀取之後、A 寫入之前完成整個結算
    assert.equal(b.ok, true)
    assert.equal(b.fromBatch, day(0))
  }
  const a = await settle({ now: afterDay(3) })
  assert.equal(a.ok, true)
  assert.equal(a.attempts, 2, '第一次 stale、第二次重新比對')
  assert.equal(a.fromBatch, null, '重新讀取後已經一致，什麼都不用寫')
  assert.equal(repo.state.history.length, 12, '沒有重複列')
  const clean = make({ matchups: season() })
  await clean.settle({ now: afterDay(3) })
  assert.equal(snapshot(repo), snapshot(clean.repo))
})

test('一直 stale（每次讀取後資料又被改）：最多重試 MAX_ATTEMPTS 次，之後略過本次並記錄，不算失敗、資料表不動', async () => {
  const { repo, settle } = make({ matchups: season() })
  let injected = 0
  repo.beforeApply = async () => {
    // 模擬別的結算在這段時間又寫進一列新的歷史（最大 id 變大）
    repo.state.history.push({ id: repo.state.nextId++, matchup_id: `junk${injected++}`, manager_id: 'ZZ-J', batch_date: day(0) })
  }
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.ok, true)
  assert.equal(out.deferred, 'stale')
  assert.equal(out.attempts, MAX_ATTEMPTS)
  assert.equal(injected, MAX_ATTEMPTS)
  assert.equal(repo.state.history.filter((r) => !String(r.matchup_id).startsWith('junk')).length, 0, '沒有寫入任何結算列')
  assert.equal(repo.state.cronRuns.at(-1).ok, true)
  assert.match(repo.state.cronRuns.at(-1).detail, /重新比對/)
})

test('拿不到鎖（另一個結算正在寫）：回傳 busy、不寫入、不重試，記錄後下一次執行補上', async () => {
  const { repo, settle } = make({ matchups: season() })
  repo.holdLock()
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.ok, true)
  assert.equal(out.deferred, 'busy')
  assert.equal(out.attempts, 1, 'busy 不重試')
  assert.equal(repo.state.history.length, 0)
  assert.match(repo.state.cronRuns.at(-1).detail, /另一個結算正在寫入/)
  repo.releaseLock()
  const next = await settle({ now: afterDay(3) })
  assert.equal(next.ok, true)
  assert.equal(repo.state.history.length, 12)
})

test('只有 manager_ratings 需要更新（歷史沒變）：fromDate 為 null，歷史列一列都不送', async () => {
  const { repo, settle } = make({ matchups: season() })
  await settle({ now: afterDay(3) })
  repo.state.ratings[0].rating += 5 // 例如被人手動改過
  const idsBefore = repo.state.history.map((r) => r.id).sort()
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.ok, true)
  assert.equal(out.fromBatch, null)
  const call = repo.callsTo('applyReplay').at(-1).args[0]
  assert.equal(call.fromDate, null)
  assert.deepEqual(call.history, [])
  assert.deepEqual(repo.state.history.map((r) => r.id).sort(), idsBefore, '歷史列沒被動到（連 id 都沒換）')
  const clean = make({ matchups: season() })
  await clean.settle({ now: afterDay(3) })
  assert.equal(snapshot(repo), snapshot(clean.repo))
})

test('單次重寫的歷史列超過上限：明確失敗並記錄，不送出請求', async () => {
  const n = MAX_REWRITE_ROWS / 2 + 1
  const big = Array.from({ length: n }, (_, i) => dbMatchup({ id: `big${i}`, manager_id_a: `ZZ-a${i}`, manager_id_b: `ZZ-b${i}`, winner_manager_id: `ZZ-a${i}` }))
  const { repo, settle } = make({ matchups: big })
  const out = await settle({ now: afterDay(0) })
  assert.equal(out.ok, false)
  assert.equal(repo.callsTo('applyReplay').length, 0)
  assert.match(repo.state.cronRuns.at(-1).error, /超過單次上限/)
})

test('manager_ratings 裡已不存在的玩家（對戰被取消定案）會被移除', async () => {
  const { repo, settle } = make({ matchups: season(), ratings: [{ manager_id: 'ZZ-GONE', rating: 530, games: 2, last_batch_date: day(0) }] })
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.ratingsRemoved, 1)
  assert.ok(!repo.state.ratings.some((r) => r.manager_id === 'ZZ-GONE'))
})

test('聯盟找不到計分方式：略過並回報數量，不影響其他對戰', async () => {
  const stray = dbMatchup({ id: 'stray', league_id: 'L-unknown', manager_id_a: 'ZZ-X', manager_id_b: 'ZZ-Y', winner_manager_id: 'ZZ-X' })
  const { repo, settle } = make({ matchups: [...season(), stray] })
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.unknownScoring, 1)
  assert.equal(out.matchups, 6)
  assert.ok(!repo.state.history.some((r) => r.matchup_id === 'stray'))
})

test('One Win、Fantasy Points 只看勝負：6:4 險勝和 10:0 完勝加分一樣', async () => {
  const close = dbMatchup({ id: 'c1', league_id: 'LO', end_date: day(0), manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A', score_a: 6, score_b: 4 })
  const sweep = dbMatchup({ id: 'c2', league_id: 'LP', end_date: day(0), manager_id_a: 'ZZ-C', manager_id_b: 'ZZ-D', winner_manager_id: 'ZZ-C', score_a: 10, score_b: 0 })
  const { repo, settle } = make({ matchups: [close, sweep], scoring: { LO: 'Head-to-Head One Win', LP: 'Head-to-Head Fantasy Points' } })
  await settle({ now: afterDay(0) })
  const deltaOf = (id, m) => repo.state.history.find((r) => r.matchup_id === id && r.manager_id === m).delta
  assert.equal(deltaOf('c1', 'ZZ-A'), deltaOf('c2', 'ZZ-C'))
})

test('觀測性：略過的對戰（勝者不是雙方）與找不到計分方式的數量大於 0 時寫進 cron_business_runs 的 detail；等於 0 時不出現', async () => {
  const normal = make({ matchups: season() })
  await normal.settle({ now: afterDay(3) })
  assert.doesNotMatch(normal.repo.state.cronRuns.at(-1).detail, /略過|找不到計分方式/)

  const badWinner = dbMatchup({ id: 'bad1', manager_id_a: 'ZZ-X', manager_id_b: 'ZZ-Y', winner_manager_id: 'ZZ-OTHER' })
  const selfPlay = dbMatchup({ id: 'bad2', manager_id_a: 'ZZ-S', manager_id_b: 'ZZ-S', winner_manager_id: 'ZZ-S' })
  const stray = dbMatchup({ id: 'bad3', league_id: 'L-unknown', manager_id_a: 'ZZ-P', manager_id_b: 'ZZ-Q', winner_manager_id: 'ZZ-P' })
  const { repo, settle } = make({ matchups: [...season(), badWinner, selfPlay, stray] })
  const out = await settle({ now: afterDay(3) })
  assert.equal(out.ok, true)
  assert.equal(out.skipped, 2)
  assert.equal(out.unknownScoring, 1)
  const detail = repo.state.cronRuns.at(-1).detail
  assert.equal(repo.state.cronRuns.at(-1).ok, true, '資料異常不算排程失敗')
  assert.match(detail, /略過 2 場（勝者不是雙方或自己對自己）/)
  assert.match(detail, /找不到計分方式 1 場/)
})

test('is_tie = true 且 winner_manager_id 有值：視為和局（與 PR 1 報告一致），雙方各一列都是 tie', async () => {
  const tied = dbMatchup({ id: 'tie1', winner_manager_id: 'ZZ-A', is_tie: true, score_a: 5, score_b: 5, week_type: 'playoffs' })
  const { repo, settle } = make({ matchups: [tied] })
  const out = await settle({ now: afterDay(0) })
  assert.equal(out.ok, true)
  assert.deepEqual(repo.state.history.map((r) => r.result), ['tie', 'tie'])
  assert.deepEqual(repo.state.ratings.map((r) => r.rating).sort(), [500, 500])
})

// ───────────── 結算通知（#484 PR 8）─────────────
test('結算通知：每位玩家每次一則（system，連結 /rating），重跑不重複；沒有新結算日就不通知', async () => {
  const { repo, settle } = make({ matchups: [season()[0]] })
  const out = await settle({ now: afterDay(0) })
  assert.equal(out.notified, 2)
  assert.equal(out.notifyError, null)
  const notices = repo.state.notifications
  assert.equal(notices.length, 2)
  const a = notices.find((n) => n.manager === 'ZZ-A')
  assert.equal(a.kind, 'system')
  assert.equal(a.link, '/rating')
  assert.equal(a.dedupe, `rating:${day(0)}`)
  const direct = settleMatchup({ ratingA: 500, ratingB: 500, gamesA: 0, gamesB: 0, scoringType: H2H, result: 'win', catShare: 0.8 })
  const r1 = (n) => (Math.round(n * 10) / 10).toFixed(1)
  assert.equal(a.title, `積分結算 +${r1(direct.deltaA)}：目前 ${(500 + direct.deltaA).toFixed(2)} 分`)
  assert.match(a.body, /結算 1 場（1勝），白銀。$/)
  assert.doesNotMatch(a.body, /定位中/)
  assert.equal(notices.find((n) => n.manager === 'ZZ-B').title, `積分結算 −${r1(-direct.deltaB)}：目前 ${(500 + direct.deltaB).toFixed(2)} 分`)

  const again = await settle({ now: afterDay(0) }) // 沒有變動：不寫、不通知
  assert.equal(again.notified ?? 0, 0)
  assert.equal(repo.state.notifications.length, 2)
  assert.equal(repo.callsTo('notifyMany').length, 1)
})

test('結算通知：下一週只通知新結算的那一天；一次補結算多天只通知最新的一天', async () => {
  const { repo, settle } = make({ matchups: season() })
  await settle({ now: afterDay(0) })
  assert.equal(repo.state.notifications.length, 4) // A、B、C、D 各一則（第 1 週）
  await settle({ now: afterDay(2) }) // 第 2、3 週一起結算：每人只收到第 3 週那一則
  const dates = repo.state.notifications.map((n) => n.dedupe)
  assert.equal(dates.filter((d) => d === `rating:${day(1)}`).length, 0, '第 2 週沒有單獨通知')
  assert.equal(dates.filter((d) => d === `rating:${day(2)}`).length, 4)
  assert.equal(repo.state.notifications.length, 8)
})

test('結算通知：寫入失敗不影響結算（分數與歷史照寫），錯誤記在排程紀錄', async () => {
  const { repo, settle } = make({ matchups: [season()[0]] })
  repo.failNext('notifyMany')
  const out = await settle({ now: afterDay(0) })
  assert.equal(out.ok, true)
  assert.equal(out.notified, 0)
  assert.match(out.notifyError, /notifyMany 假失敗/)
  assert.equal(repo.state.history.length, 2)
  assert.equal(repo.state.ratings.length, 2)
  assert.match(repo.state.cronRuns.at(-1).detail, /通知寫入失敗/)
  assert.equal(repo.state.cronRuns.at(-1).ok, true)
})

test('結算通知：測試聯盟與開關關閉都不通知', async () => {
  const t = make({ matchups: [dbMatchup({ id: 't1', league_id: 'LT', end_date: day(0), manager_id_a: 'ZZ-A', manager_id_b: 'ZZ-B', winner_manager_id: 'ZZ-A' })], testLeagues: ['LT'] })
  await t.settle({ now: afterDay(0) })
  assert.equal(t.repo.callsTo('notifyMany').length, 0)
  const off = make({ matchups: [season()[0]] }, OFF)
  await off.settle({ now: afterDay(0) })
  assert.equal(off.repo.callsTo('notifyMany').length, 0)
})
