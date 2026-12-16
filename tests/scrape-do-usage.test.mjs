// #117：Scrape.do 用量涵蓋所有抓取路徑、本月用量由資料庫加總、計數器每次請求各自一份。
// 全部用記憶體假資料庫與假的 Scrape.do 回應：不打官網、不扣額度。
import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeDb } from '../scripts/fake-db.mjs'
import { createScrapeDoMeter, scrapeDoFetch, clearScrapeDoTokenCache } from '../src/lib/server/domains/adminCpbl/cpblLive.js'
import { trackScrapeDo, recordScrapeDoUsage, loadScrapeDoUsage, monthStartIso } from '../src/lib/server/domains/adminCpbl/scrapeDoUsage.js'
import { manualIngest, ingestToday } from '../src/lib/server/domains/adminCpbl/cpblIngest.js'
import { runLiveTick, DEFAULT_CONFIG } from '../src/lib/server/domains/adminCpbl/cpblLiveSync.js'
import { runTransTick } from '../src/lib/server/domains/adminCpbl/cpblTransSync.js'
import { SCRAPE_DO_SOURCES } from '../src/lib/shared/scrapeDoSources.js'

// ── 假的 Scrape.do ─────────────────────────────────────────────────────
const realFetch = globalThis.fetch
const env = { via: process.env.CPBL_FETCH_VIA, token: process.env.SCRAPE_DO_TOKEN }
let remaining = 100000
let calls = []
function useFakeScrapeDo({ cost = 10, delay = () => 0 } = {}) {
  process.env.CPBL_FETCH_VIA = 'scrapedo'
  process.env.SCRAPE_DO_TOKEN = 'test-token'
  clearScrapeDoTokenCache()
  calls = []
  globalThis.fetch = async (url, init = {}) => {
    const target = new URL(url).searchParams.get('url')
    calls.push({ target, method: init.method || 'GET' })
    await new Promise((r) => setTimeout(r, delay(target)))
    remaining -= cost
    const headers = { 'scrape.do-request-cost': String(cost), 'scrape.do-remaining-credits': String(remaining) }
    if (target.includes('/box/getlive')) {
      const gameSno = Number(new URLSearchParams(init.body).get('GameSno'))
      return new Response(JSON.stringify(liveJson(gameSno)), { status: 200, headers })
    }
    return new Response('<input name="__RequestVerificationToken" type="hidden" value="tok123" />', { status: 200, headers })
  }
}
function restore() {
  globalThis.fetch = realFetch
  if (env.via === undefined) delete process.env.CPBL_FETCH_VIA; else process.env.CPBL_FETCH_VIA = env.via
  if (env.token === undefined) delete process.env.SCRAPE_DO_TOKEN; else process.env.SCRAPE_DO_TOKEN = env.token
  clearScrapeDoTokenCache()
}
const liveJson = (gameSno) => ({
  Success: true,
  CurtGameDetailJson: JSON.stringify({ GameDate: '2027-04-10T00:00:00', GameStatus: 3, GameStatusChi: '比賽結束', VisitingTeamCode: 'ACN', VisitingTeamName: '中信兄弟', HomeTeamCode: 'ADD', HomeTeamName: '統一7-ELEVEn獅', VisitingTotalScore: 1, HomeTotalScore: 2 + gameSno }),
  GameDetailJson: '[]', ScoreboardJson: '[]', LiveLogJson: '[]', BattingJson: '[]', PitchingJson: '[]', FirstSnoJson: '[]',
})

const at = (hhmm, date = '2027-04-10') => new Date(`${date}T${hhmm}:00+08:00`)
const sched = (gameNo, hhmm = '18:35') => ({ uuid: `u${gameNo}`, date: '2027-04-10', game_no: gameNo, time: at(hhmm).toISOString(), is_postponed: false, major_game: true, stage: 'regular_season', remark: null, away: '中信兄弟', home: '統一獅', away_team_score: null, home_team_score: null })

// ── 計數器：每次請求各自一份 ─────────────────────────────────────────────
test('計數器：兩個同時進行的請求各算各的（不再是模組全域變數）', async (t) => {
  t.after(restore)
  useFakeScrapeDo({ delay: (u) => (u.includes('a') ? 20 : 5) })
  const a = createScrapeDoMeter()
  const b = createScrapeDoMeter()
  await Promise.all([
    (async () => { await scrapeDoFetch({ url: 'https://www.cpbl.com.tw/a', meter: a }); await scrapeDoFetch({ url: 'https://www.cpbl.com.tw/a2', meter: a }) })(),
    (async () => { for (let i = 0; i < 3; i++) await scrapeDoFetch({ url: 'https://www.cpbl.com.tw/b', meter: b }) })(),
  ])
  assert.deepEqual([a.calls, a.credits], [2, 20])
  assert.deepEqual([b.calls, b.credits], [3, 30])
  assert.equal(typeof a.remaining, 'number')
})

// ── 寫入用量 ─────────────────────────────────────────────────────────
test('trackScrapeDo：抓取失敗也記錄已扣的 credits；一個請求都沒打就不寫', async () => {
  const db = fakeDb({ scrape_do_usage: [] })
  const now = at('12:00')
  await assert.rejects(trackScrapeDo(db, 'admin_box_ingest', async (m) => {
    m.add(new Response('', { headers: { 'scrape.do-request-cost': '10', 'scrape.do-remaining-credits': '500' } }))
    throw new Error('官網壞了')
  }, { now }), /官網壞了/)
  await trackScrapeDo(db, 'live', async () => 'nothing fetched', { now })
  assert.equal(db.t.scrape_do_usage.length, 1)
  assert.deepEqual(
    (({ source, calls, credits, remaining, used_at }) => ({ source, calls, credits, remaining, used_at }))(db.t.scrape_do_usage[0]),
    { source: 'admin_box_ingest', calls: 1, credits: 10, remaining: 500, used_at: now.toISOString() },
  )
})

test('recordScrapeDoUsage：資料表還沒建立時不丟錯（只記 log），抓取照常', async (t) => {
  const err = t.mock.method(console, 'error', () => {})
  const meter = createScrapeDoMeter()
  meter.calls = 1; meter.credits = 10
  assert.equal(await recordScrapeDoUsage(fakeDb(), 'live', meter), null)
  assert.match(String(err.mock.calls[0].arguments[0]), /20270153/)
})

test('所有來源都有中文名稱', () => {
  for (const k of ['live', 'trans', 'cron_today', 'cron_backfill', 'admin_box_ingest', 'admin_cpbl_import', 'script']) assert.ok(SCRAPE_DO_SOURCES[k], k)
})

// ── 各抓取路徑都會記錄 ─────────────────────────────────────────────────
test('後台數據登錄帶入（manualIngest）：記一筆 admin_cpbl_import，回報的 credits 只算這一次', async (t) => {
  t.after(restore)
  useFakeScrapeDo()
  const db = fakeDb({ scrape_do_usage: [], cpbl_schedule: [sched(5)] })
  const r = await manualIngest(db, { season: 2027, kindCode: 'A', gameNo: 5 }, { now: at('22:00'), usageSource: 'admin_cpbl_import' })
  assert.equal(r.outcome, 'ok')
  assert.equal(calls.length, 2, '頁面 + getlive')
  assert.equal(r.scrapeDo.credits, 20)
  assert.equal(db.t.scrape_do_usage.length, 1)
  assert.equal(db.t.scrape_do_usage[0].source, 'admin_cpbl_import')
  assert.equal(db.t.scrape_do_usage[0].credits, 20)
  assert.equal(db.t.scrape_do_usage[0].detail.game, '2027-A-5')
})

test('排程抓今天（ingestToday，cron/cpbl-ingest 預設模式）：記一筆 cron_today', async (t) => {
  t.after(restore)
  useFakeScrapeDo()
  const db = fakeDb({ scrape_do_usage: [], cpbl_schedule: [sched(5, '17:05'), sched(6, '18:35')] })
  const r = await ingestToday(db, { now: at('19:00'), delayMs: 0, concurrency: 3 })
  assert.equal(r.processed.length, 2)
  assert.equal(calls.length, 3, '同一個 session：頁面一次 + 每場一次')
  assert.deepEqual(db.t.scrape_do_usage.map((u) => [u.source, u.calls, u.credits]), [['cron_today', 3, 30]])
  assert.deepEqual(db.t.scrape_do_usage[0].detail, { processed: 2, errors: 0, blocked: false })
})

test('dry-run 不打 Scrape.do，也不寫用量', async (t) => {
  t.after(restore)
  useFakeScrapeDo()
  const db = fakeDb({ scrape_do_usage: [], cpbl_schedule: [sched(5, '17:05')] })
  await ingestToday(db, { now: at('19:00'), dryRun: true })
  assert.equal(calls.length, 0)
  assert.equal(db.t.scrape_do_usage.length, 0)
})

test('升降登錄（runTransTick）：記一筆 trans，執行紀錄的 credits 也是這一輪的', async () => {
  const db = fakeDb({ scrape_do_usage: [] })
  const fetchHtml = async (y, m, { meter }) => {
    meter.add(new Response('', { headers: { 'scrape.do-request-cost': '10', 'scrape.do-remaining-credits': '7000' } }))
    return '<table></table>'
  }
  const res = await runTransTick(db, { now: at('17:00', '2027-04-15'), force: true, trigger: 'manual', apply: false, fetchHtml })
  assert.equal(res.credits, 10)
  assert.equal(res.remaining, 7000)
  assert.deepEqual(db.t.scrape_do_usage.map((u) => [u.source, u.credits]), [['trans', 10]])
  assert.equal(db.t.cpbl_live_runs[0].credits, 10)
})

test('即時同步（runLiveTick）：記一筆 live', async (t) => {
  t.after(restore)
  useFakeScrapeDo()
  const db = fakeDb({ scrape_do_usage: [], cpbl_schedule: [sched(5, '18:35'), sched(6, '18:35')], cpbl_live_config: [{ id: 1, ...DEFAULT_CONFIG, enabled: true, sync_lineup: false }] })
  const err = t.mock.method(console, 'error', () => {})
  const res = await runLiveTick(db, { now: at('18:40'), delayMs: 0 })
  assert.equal(res.status, 'ok', res.message)
  assert.equal(res.credits, 30)
  assert.deepEqual(db.t.scrape_do_usage.map((u) => [u.source, u.credits]), [['live', 30]])
  err.mock.restore()
})

// ── 本月用量：資料庫加總、所有來源一起算進上限 ─────────────────────────────
test('即時同步的本月上限包含其他來源（後台匯入、補抓）的用量', async (t) => {
  t.after(restore)
  useFakeScrapeDo()
  const now = at('18:40')
  const db = fakeDb({
    cpbl_schedule: [sched(5, '18:35')],
    cpbl_live_config: [{ id: 1, ...DEFAULT_CONFIG, enabled: true, sync_lineup: false, monthly_credit_cap: 100 }],
    scrape_do_usage: [
      { used_at: at('10:00', '2027-04-02').toISOString(), source: 'admin_cpbl_import', credits: 50, remaining: 9000 },
      { used_at: at('03:00', '2027-04-05').toISOString(), source: 'cron_backfill', credits: 40, remaining: 8960 },
      { used_at: at('10:00', '2027-03-31').toISOString(), source: 'live', credits: 999, remaining: 9999 }, // 上個月不算
    ],
  })
  const res = await runLiveTick(db, { now, delayMs: 0 })
  assert.equal(res.status, 'capped', res.message)
  assert.match(res.message, /本月已用 90 credits/)
  assert.equal(calls.length, 0, '超過上限就一個請求都不打')
})

test('loadScrapeDoUsage：用資料庫函式的結果，換算成後台要的欄位', async () => {
  const now = at('12:00', '2027-04-10')
  let args
  const db = { rpc: async (name, a) => { args = { name, ...a }; return { data: { month_credits: '300', today_credits: 20, runs: 7, active_days: 3, by_source: { live: 200, admin_cpbl_import: 100 }, last_remaining: 4321, last_remaining_at: '2027-04-10T03:00:00Z' }, error: null } } }
  const u = await loadScrapeDoUsage(db, now)
  assert.equal(args.name, 'scrape_do_usage_summary')
  assert.equal(args.p_month_start, monthStartIso(now))
  assert.equal(args.p_month_start, '2027-03-31T16:00:00.000Z')
  assert.equal(args.p_day_start, '2027-04-09T16:00:00.000Z')
  assert.equal(u.monthCredits, 300)
  assert.equal(u.lastRemaining, 4321)
  assert.equal(u.perActiveDay, 100)
  assert.equal(u.projectedMonth, 900) // 300 / 10 天 × 30 天
  assert.deepEqual(u.bySource, { live: 200, admin_cpbl_import: 100 })
  assert.equal(u.source, 'ledger')
})

test('loadScrapeDoUsage：資料庫函式還沒建立（PGRST202）→ 退回舊算法加總 cpbl_live_runs', async () => {
  const now = at('12:00', '2027-04-10')
  const db = fakeDb({ cpbl_live_runs: [
    { id: 1, ran_at: at('10:00', '2027-04-02').toISOString(), credits: 30, remaining: 900 },
    { id: 2, ran_at: at('10:00', '2027-04-10').toISOString(), credits: 20, remaining: 880 },
    { id: 3, ran_at: at('10:00', '2027-03-30').toISOString(), credits: 500, remaining: 1000 },
  ] })
  const u = await loadScrapeDoUsage(db, now)
  assert.equal(u.source, 'legacy')
  assert.equal(u.monthCredits, 50)
  assert.equal(u.todayCredits, 20)
  assert.equal(u.lastRemaining, 880)
})

test('loadScrapeDoUsage：其他資料庫錯誤照常丟出（不會悄悄當成 0）', async () => {
  const db = { rpc: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }
  await assert.rejects(loadScrapeDoUsage(db, new Date()), (e) => e.code === '57014')
})
