import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'
import { createFakeRatingRepo, dbMatchup } from './rating-fake-repo.mjs'

// 結算服務接上實力分（#484 PR 4b-2）：資料讀取、跟 replay(skill) 直接呼叫一致、測試盟排除、歷史列兩欄、舊資料、觀測。
// 用記憶體假 repo；只用 ZZ 假玩家與假聯盟。

const fakeDb = installFakeDb()
after(() => fakeDb.restore())
const { createSettleRatings, historyFromDb, historyToDb, MAX_REWRITE_ROWS } = await import('../src/lib/server/domains/rating/service.js')
const { replay, firstDifferentBatch, diffRatings, isSettleable } = await import('../src/lib/shared/ratingReplay.js')
const { buildSkillInputs, RATING_SEASON_START } = await import('../src/lib/shared/ratingInputs.js')

const H2H = 'Head-to-Head'
const ON = async () => ({ value: true, error: null })
const OFF = async () => ({ value: false, error: null })
// 台灣 2027-04-19 00:30（UTC 04-18 16:30）：04-11、04-18 結束的對戰都已「隔天」
const NOW = new Date('2027-04-18T16:30:00Z')
const WEEKS = [['2027-04-05', '2027-04-11'], ['2027-04-12', '2027-04-18']]

// 兩個聯盟：L1 八位（ZZ-M1～M8）、L2 九位（ZZ-N1～N8 ＋ 跨聯盟的 ZZ-M1，沒有對戰、只有球隊成績）；另有一個外插範圍的聯盟 L3（可選）與測試盟 LT（可選）
const rosterOf = (bat) => ({ C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: bat - 5, Util: 1, SP: 2, RP: 2, P: 2, BN: 3, Minor: 1 }) // 打擊先發名額 = bat、投手 6
const nm = (prefix, n) => Array.from({ length: n }, (_, i) => `ZZ-${prefix}${i + 1}`)

const statRow = (league, manager, k, w, [ws, we], boost = 0) => ({
  league_id: league, manager_id: manager, week_start: ws, week_end: we,
  b_pa: 30, b_ab: 25, b_hr: 1 + (k % 5) + w + boost, b_rbi: 3 + ((k * 7) % 6) + boost, b_sb: k % 4, b_avg: 0.2 + (k % 9) * 0.01, b_r: 3 + (k % 7) + boost,
  p_outs: 30, p_k: 5 + (k % 9) + boost, p_w: k % 3, p_era: 5 - (k % 5) * 0.5, p_whip: 1.6 - (k % 6) * 0.1, p_qs: k % 2,
})

function world({ withL3 = false, withTest = false } = {}) {
  const l1 = nm('M', 8)
  const l2 = nm('N', 8)
  const members = [...l1.map((m) => ({ league_id: 'L1', manager_id: m })), ...[...l2, 'ZZ-M1'].map((m) => ({ league_id: 'L2', manager_id: m }))]
  const rosters = { L1: rosterOf(9), L2: rosterOf(9) }
  const scoring = { L1: H2H, L2: H2H }
  const weekly = []
  let k = 0
  WEEKS.forEach((wk, w) => {
    k = 0
    for (const m of l1) weekly.push(statRow('L1', m, k++, w, wk))
    for (const m of [...l2, 'ZZ-M1']) weekly.push(statRow('L2', m, k++, w, wk))
  })
  const matchups = []
  const pairs = (league, ids, endDate, weekNumber, base) => {
    for (let i = 0; i + 1 < ids.length; i += 2) {
      const aWins = (i / 2 + weekNumber) % 3 !== 0
      matchups.push(dbMatchup({
        id: `${base}${i / 2}`, league_id: league, week_number: weekNumber, end_date: endDate,
        manager_id_a: ids[i], manager_id_b: ids[i + 1], winner_manager_id: aWins ? ids[i] : ids[i + 1], score_a: aWins ? 7 : 3, score_b: aWins ? 3 : 7,
      }))
    }
  }
  WEEKS.forEach(([, we], w) => {
    pairs('L1', l1, we, w + 1, `a${w}`)
    pairs('L2', l2, we, w + 1, `b${w}`)
  })
  if (withL3) {
    const l3 = nm('P', 8)
    members.push(...l3.map((m) => ({ league_id: 'L3', manager_id: m })))
    rosters.L3 = rosterOf(20) // 打擊先發 20：超出 6～17 但在 1.5 倍（25.5）以內 → 外插
    scoring.L3 = H2H
    WEEKS.forEach((wk, w) => l3.forEach((m, i) => weekly.push(statRow('L3', m, i + 3, w, wk))))
  }
  const testLeagues = []
  if (withTest) {
    // 測試盟：成績極端、成員很多，若被當成正式聯盟會改變全站池的百分位與 LSI
    const lt = nm('T', 8)
    members.push(...lt.map((m) => ({ league_id: 'LT', manager_id: m })))
    rosters.LT = rosterOf(9)
    scoring.LT = H2H
    WEEKS.forEach((wk, w) => lt.forEach((m, i) => weekly.push(statRow('LT', m, i, w, wk, 40))))
    WEEKS.forEach(([, we], w) => pairs('LT', lt, we, w + 1, `t${w}`))
    testLeagues.push('LT')
  }
  return { matchups, weekly, members, rosters, scoring, testLeagues }
}

const make = (w, opts = {}, flag = ON, extra = {}) => {
  const repo = createFakeRatingRepo({ matchups: w.matchups, weekly: w.weekly, members: w.members, rosters: w.rosters, scoring: w.scoring, testLeagues: w.testLeagues, ...extra })
  return { repo, settle: createSettleRatings({ repo, readFlagFn: flag, ...opts }) }
}
const sum = (repo) => repo.state.ratings.reduce((s, r) => s + r.rating, 0)

// 不經過服務、直接用純函式算出同樣的結果（和服務的資料轉換獨立）
const direct = (w, { today = '2027-04-19', seasonStart = RATING_SEASON_START } = {}) => {
  const test = new Set(w.testLeagues)
  const settleable = w.matchups.filter((r) => !test.has(r.league_id)).map((r) => ({
    id: r.id, leagueId: r.league_id, weekNumber: r.week_number, weekType: r.week_type, endDate: r.end_date, a: r.manager_id_a, b: r.manager_id_b,
    winner: r.winner_manager_id, isTie: Boolean(r.is_tie), scoreA: r.score_a, scoreB: r.score_b, tieCats: r.tie_categories_count, scoringType: w.scoring[r.league_id],
  })).filter((m) => isSettleable(m, { today }))
  const settings = Object.keys(w.rosters).map((id) => ({ league_id: id, roster_positions: w.rosters[id] }))
  const inputs = buildSkillInputs({ weeklyRows: w.weekly, leagueSettings: settings, leagueMembers: w.members, testLeagueIds: test, seasonStart })
  return { ...replay(settleable, { skill: inputs.provider }), inputs }
}

test('開關關閉：不讀任何實力分資料（每週成績、聯盟成員、聯盟設定都不查）', async () => {
  const { repo, settle } = make(world(), {}, OFF)
  assert.deepEqual(await settle({ now: NOW }), { ok: true, skipped: 'disabled' })
  assert.equal(repo.calls.length, 0)
  for (const fn of ['listWeeklyStats', 'listLeagueMembers', 'listLeagueSettings']) assert.equal(repo.callsTo(fn).length, 0, fn)
})

test('開關開啟但沒有可結算的對戰：也不讀每週成績與聯盟成員（只有聯盟設定與對戰）', async () => {
  const w = world()
  const { repo, settle } = make({ ...w, matchups: [] })
  const out = await settle({ now: NOW })
  assert.equal(out.ok, true)
  assert.equal(repo.callsTo('listWeeklyStats').length, 0)
  assert.equal(repo.callsTo('listLeagueMembers').length, 0)
  assert.equal(out.skill, null)
})

test('實力分接進結算：寫進資料庫的歷史與目前分數，和直接呼叫 replay(skill) 逐列一致，而且實力分真的有作用', async () => {
  const w = world()
  const { repo, settle } = make(w)
  const out = await settle({ now: NOW })
  assert.equal(out.ok, true)
  const expected = direct(w)
  const stored = repo.state.history.map(historyFromDb)
  assert.equal(firstDifferentBatch(stored, expected.rows), null, '歷史列與直接重放一致')
  assert.equal(stored.length, expected.rows.length)
  const d = diffRatings(repo.state.ratings.map((r) => ({ managerId: r.manager_id, rating: r.rating, games: r.games, lastBatchDate: r.last_batch_date })), expected.ratings)
  assert.deepEqual(d, { upsert: [], remove: [] }, '目前分數與直接重放一致')
  // 實力分真的有被用上（不然「一致」可能只是兩邊都沒用到）
  assert.ok(stored.some((r) => r.lsiMultiplier !== 1), '有聯盟強度倍率')
  assert.ok(stored.some((r) => r.anchorPull !== 0), '有錨點拉回')
  assert.ok(Math.abs(sum(repo) - 500 * repo.state.ratings.length) < 1e-9, '守恆：總和 = 500 × 人數')
  // 同一批拉回量總和為 0
  for (const date of new Set(stored.map((r) => r.batchDate))) {
    assert.ok(Math.abs(stored.filter((r) => r.batchDate === date).reduce((s, r) => s + r.anchorPull, 0)) < 1e-9, `${date} 拉回量總和為 0`)
  }
})

test('讀取的範圍：每週成績從賽季起始日起讀；seasonStart 可覆寫，晚於週起始日的資料不採信', async () => {
  const w = world()
  const { repo, settle } = make(w)
  await settle({ now: NOW })
  assert.equal(repo.callsTo('listWeeklyStats')[0].args[0], RATING_SEASON_START)
  assert.equal(RATING_SEASON_START, '2027-01-01')

  // 把賽季起始日設在第二週：第一週的成績不採信 → 04-11 那批沒有任何實力分（倍率 1、沒有拉回）
  const late = make(w, { seasonStart: '2027-04-12' })
  await late.settle({ now: NOW })
  assert.equal(late.repo.callsTo('listWeeklyStats')[0].args[0], '2027-04-12')
  const first = late.repo.state.history.filter((r) => r.batch_date === '2027-04-11')
  assert.ok(first.length > 0)
  assert.ok(first.every((r) => r.lsi_multiplier === 1 && r.anchor_pull === 0))
  // 預設的賽季起始日則有實力分
  assert.ok(repo.state.history.filter((r) => r.batch_date === '2027-04-11').some((r) => r.lsi_multiplier !== 1))
})

test('測試聯盟排除：測試盟的每週成績與成員不進全站池、不影響 LSI，結果和沒有測試盟時完全相同', async () => {
  const plain = make(world())
  const withTest = make(world({ withTest: true }))
  await plain.settle({ now: NOW })
  await withTest.settle({ now: NOW })
  const strip = (repo) => JSON.stringify(repo.state.history.map(({ id, settled_at, ...r }) => r))
  assert.equal(strip(withTest.repo), strip(plain.repo))
  assert.equal(JSON.stringify(withTest.repo.state.ratings.map(({ updated_at, ...r }) => r)), JSON.stringify(plain.repo.state.ratings.map(({ updated_at, ...r }) => r)))
  assert.ok(!withTest.repo.state.history.some((r) => r.league_id === 'LT'))
})

test('歷史列的兩欄：寫入、再結算一次沒有變動（不重寫）；舊資料沒有這兩欄時視為倍率 1、拉回 0', async () => {
  const w = world()
  const { repo, settle } = make(w)
  await settle({ now: NOW })
  const first = repo.callsTo('applyReplay').length
  assert.equal(first, 1)
  assert.ok(repo.state.history.every((r) => typeof r.lsi_multiplier === 'number' && typeof r.anchor_pull === 'number'), '兩欄都有寫入')
  const again = await settle({ now: NOW })
  assert.equal(again.fromBatch, null)
  assert.equal(repo.callsTo('applyReplay').length, first, '沒有變動就不寫')

  // 沒有實力分資料（沒有任何每週成績）算出來的歷史，等於 migration 之前的舊資料：拿掉兩欄後再結算，不會被判定為變動
  const bare = make({ ...w, weekly: [], members: [] })
  await bare.settle({ now: NOW })
  assert.ok(bare.repo.state.history.every((r) => r.lsi_multiplier === 1 && r.anchor_pull === 0))
  for (const r of bare.repo.state.history) {
    delete r.lsi_multiplier
    delete r.anchor_pull
  }
  const before = bare.repo.callsTo('applyReplay').length
  const out = await bare.settle({ now: NOW })
  assert.equal(out.fromBatch, null, '舊資料沒有這兩欄不算變動')
  assert.equal(bare.repo.callsTo('applyReplay').length, before)
  // 反過來：有實力分資料時，同樣的舊資料就是變動（倍率與拉回不同），從第一個結算日起整批改寫
  const upgraded = createSettleRatings({ repo: bare.repo, readFlagFn: ON })
  bare.repo.state.weekly = w.weekly
  bare.repo.state.members = w.members
  const out2 = await upgraded({ now: NOW })
  assert.equal(out2.fromBatch, '2027-04-11')
  assert.ok(bare.repo.state.history.some((r) => r.anchor_pull !== 0))
})

test('historyToDb／historyFromDb：兩欄來回一致；資料庫回 null 或沒有欄位時視為 1 與 0', () => {
  const row = { matchupId: 'm', managerId: 'a', opponentId: 'b', leagueId: 'L', weekNumber: 1, batchDate: '2027-04-11', ratingBefore: 500, ratingAfter: 512, gamesBefore: 0, expected: 0.5, score: 1, k: 36, delta: 12, playoff: false, scoringType: H2H, result: 'win', fingerprint: 'f', lsiMultiplier: 1.0125, anchorPull: -0.4 }
  const db = historyToDb(row)
  assert.equal(db.lsi_multiplier, 1.0125)
  assert.equal(db.anchor_pull, -0.4)
  assert.deepEqual(historyFromDb({ ...db, id: 1 }), row)
  const legacy = historyFromDb({ ...db, lsi_multiplier: null, anchor_pull: undefined })
  assert.equal(legacy.lsiMultiplier, 1)
  assert.equal(legacy.anchorPull, 0)
  const { lsiMultiplier, anchorPull, ...bare } = row
  assert.equal(historyToDb(bare).lsi_multiplier, 1)
  assert.equal(historyToDb(bare).anchor_pull, 0)
})

test('酬載大小估算：每列約 0.7 KB（含兩個新欄位，UUID 與指紋佔大半），一整季（約 6400 列）全部重寫約 4.7 MB，上限列數 20000 足夠', () => {
  const row = { matchupId: '00000000-0000-0000-0000-000000000001', managerId: '00000000-0000-0000-0000-0000000000a1', opponentId: '00000000-0000-0000-0000-0000000000a2', leagueId: '00000000-0000-0000-0000-0000000000b1', weekNumber: 12, batchDate: '2027-06-07', ratingBefore: 512.3456789012345, ratingAfter: 521.1234567890123, gamesBefore: 11, expected: 0.5123456789012345, score: 0.88, k: 24.678901234567, delta: 8.7777777777777, playoff: false, scoringType: 'Head-to-Head', result: 'win', fingerprint: '00000000-0000-0000-0000-0000000000a1|00000000-0000-0000-0000-0000000000a2|00000000-0000-0000-0000-0000000000a1|0|7|3|0|regular_season|2027-06-07|Head-to-Head', lsiMultiplier: 1.0281234567890123, anchorPull: -0.4123456789012345 }
  const bytes = JSON.stringify(historyToDb(row)).length
  assert.ok(bytes < 800, `每列 ${bytes} 位元組`)
  assert.ok(bytes * 6400 < 5 * 1024 * 1024, '一季（約 6400 列）全部重寫低於 5 MB')
  assert.ok(MAX_REWRITE_ROWS >= 20000)
})

test('觀測：cron_business_runs 的 detail 寫出實力分人數與拉回統計；聯盟設定超出範圍時寫出外插數；回應帶 skill 統計', async () => {
  const w = world()
  const { repo, settle } = make(w)
  const out = await settle({ now: NOW })
  const detail = repo.state.cronRuns.at(-1).detail
  assert.match(detail, /實力分 \d+ 人、錨點拉回 \d+ 次（平均 \d+\.\d{2} 分）；讀取每週成績 \d+ 毫秒/)
  assert.ok(Number.isFinite(out.skill.weeklyReadMs) && out.skill.weeklyReadMs >= 0)
  assert.doesNotMatch(detail, /超出已觀測範圍/)
  assert.ok(out.skill.skillPlayers > 0)
  assert.ok(out.skill.pulled > 0)
  assert.ok(out.skill.meanAbsPull > 0)
  assert.deepEqual(out.skill.outOfRangeLeagues, { extrapolated: 0, neutral: 0 })

  const extra = make(world({ withL3: true }))
  const out3 = await extra.settle({ now: NOW })
  assert.deepEqual(out3.skill.outOfRangeLeagues, { extrapolated: 1, neutral: 0 })
  assert.match(extra.repo.state.cronRuns.at(-1).detail, /超出已觀測範圍：外插 1、視為中性 0 個聯盟/)
})

test('讀取失敗：每週成績或聯盟成員讀不到時回報失敗、不寫任何資料；stale 重讀會重新讀取實力分資料', async () => {
  const w = world()
  for (const fn of ['listWeeklyStats', 'listLeagueMembers']) {
    const { repo, settle } = make(w)
    repo.failNext(fn)
    const out = await settle({ now: NOW })
    assert.equal(out.ok, false, fn)
    assert.equal(repo.state.history.length, 0)
    assert.equal(repo.callsTo('applyReplay').length, 0)
    assert.equal(repo.state.cronRuns.at(-1).ok, false)
  }
  // stale：讀取之後、寫入之前別的結算改了資料 → 整個重讀（含實力分資料）再重放一次
  const { repo, settle } = make(w)
  let once = true
  repo.beforeApply = async () => {
    if (!once) return
    once = false
    repo.state.history.push({ id: 9999, matchup_id: 'zz', manager_id: 'ZZ-X', batch_date: '2099-01-01' }) // 讓列數與最大 id 都變了
  }
  const out = await settle({ now: NOW })
  assert.equal(out.ok, true)
  assert.equal(out.attempts, 2)
  assert.equal(repo.callsTo('listWeeklyStats').length, 2)
  assert.equal(repo.callsTo('listLeagueMembers').length, 2)
})

// ───────── #501：只採用有對戰的週；測試聯盟的兩處排除各自生效 ─────────
const settingsOf = (w) => Object.keys(w.rosters).map((id) => ({ league_id: id, roster_positions: w.rosters[id] }))

test('#501：preparation／makeup 週的成績不進實力分（查詢條件 .in week_type，且純函式再防禦一次）；沒有 week_type 欄位的列照舊採用', async () => {
  const w = world()
  // 查詢條件：repo 只讀 regular_season 與 playoffs
  const repoSrc = (await import('node:fs')).readFileSync(new URL('../src/lib/server/domains/rating/repo.js', import.meta.url), 'utf8')
  assert.match(repoSrc, /\.in\('week_type', \[\.\.\.RATING_WEEK_TYPES\]\)/)
  const { RATING_WEEK_TYPES, WEEKLY_STAT_COLUMNS } = await import('../src/lib/shared/ratingInputs.js')
  assert.deepEqual([...RATING_WEEK_TYPES], ['regular_season', 'playoffs'])
  assert.ok(WEEKLY_STAT_COLUMNS.includes('week_type'), '要選 week_type 欄位，純函式才能再防禦一次')

  // 純函式：在正式週外加幾列「準備週／補賽週」的極端成績，結果必須與沒有這些列時完全相同
  const common = { leagueSettings: settingsOf(w), leagueMembers: w.members, testLeagueIds: new Set(w.testLeagues) }
  const typed = w.weekly.map((r) => ({ ...r, week_type: 'regular_season' }))
  const extra = ['preparation', 'makeup'].flatMap((type, i) => typed.slice(0, 8).map((r) => ({ ...r, week_type: type, week_start: i ? '2027-04-26' : '2027-03-29', week_end: i ? '2027-05-02' : '2027-04-04', b_hr: 99, p_k: 99 })))
  const base = buildSkillInputs({ ...common, weeklyRows: typed })
  const withExtra = buildSkillInputs({ ...common, weeklyRows: [...typed, ...extra] })
  assert.equal(withExtra.inputs.teamWeeks, base.inputs.teamWeeks, '準備週與補賽週的球隊週不進池')
  const matchups = world().matchups.map((r) => ({ id: r.id, leagueId: r.league_id, weekNumber: r.week_number, weekType: r.week_type, endDate: r.end_date, a: r.manager_id_a, b: r.manager_id_b, winner: r.winner_manager_id, isTie: false, scoreA: r.score_a, scoreB: r.score_b, tieCats: 0, scoringType: H2H }))
  assert.deepEqual(replay(matchups, { skill: withExtra.provider }), replay(matchups, { skill: base.provider }), '結果逐位元相同')
  // 沒有 week_type 欄位的列（舊資料或測試資料）照舊採用
  assert.equal(buildSkillInputs({ ...common, weeklyRows: w.weekly }).inputs.teamWeeks, base.inputs.teamWeeks)
  // 同一份資料若把正式週標成 preparation，就整個不採用
  const allPrep = buildSkillInputs({ ...common, weeklyRows: typed.map((r) => ({ ...r, week_type: 'preparation' })) })
  assert.equal(allPrep.inputs.teamWeeks, 0)
})

test('測試聯盟的兩處排除各自生效：只剩「成員排除」或只剩「每週成績排除」時，各自的測試都會抓到', () => {
  const w = world({ withTest: true })
  const testRows = w.weekly.filter((r) => r.league_id === 'LT').length
  const testMembers = w.members.filter((x) => x.league_id === 'LT').length
  assert.ok(testRows > 0 && testMembers > 0)
  const normal = buildSkillInputs({ weeklyRows: w.weekly.filter((r) => r.league_id !== 'LT'), leagueSettings: settingsOf(w), leagueMembers: w.members.filter((x) => x.league_id !== 'LT'), testLeagueIds: new Set(['LT']) })

  // 只靠「成員排除」：每週成績事先拿掉測試盟的列，成員名單仍含測試盟 → 測試盟的成員不能出現在 LSI 的成員名單
  const membersOnly = buildSkillInputs({ weeklyRows: w.weekly.filter((r) => r.league_id !== 'LT'), leagueSettings: settingsOf(w), leagueMembers: w.members, testLeagueIds: new Set(['LT']) })
  assert.equal(membersOnly.leagueMembers.has('LT'), false, '成員排除：測試盟不在聯盟成員名單')
  assert.equal(membersOnly.inputs.members, normal.inputs.members, '成員總數與沒有測試盟時相同')

  // 只靠「每週成績排除」：成員名單事先拿掉測試盟，每週成績仍含測試盟的列 → 測試盟的球隊週不能進池
  const weeklyOnly = buildSkillInputs({ weeklyRows: w.weekly, leagueSettings: settingsOf(w), leagueMembers: w.members.filter((x) => x.league_id !== 'LT'), testLeagueIds: new Set(['LT']) })
  assert.equal(weeklyOnly.inputs.teamWeeks, normal.inputs.teamWeeks, '成績排除：測試盟的球隊週不進池')
  assert.equal(weeklyOnly.weekly.stats.uninformativeTeamWeeks, normal.weekly.stats.uninformativeTeamWeeks, '也不會多出「沒有資訊」的球隊週')

  // 兩處都沒有排除：兩個斷言都會失敗（證明上面兩個斷言各自真的有東西可抓）
  const none = buildSkillInputs({ weeklyRows: w.weekly, leagueSettings: settingsOf(w), leagueMembers: w.members, testLeagueIds: new Set() })
  assert.equal(none.leagueMembers.has('LT'), true)
  assert.equal(none.inputs.teamWeeks, normal.inputs.teamWeeks + testRows)
})
